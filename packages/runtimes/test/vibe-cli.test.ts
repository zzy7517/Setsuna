/*
 * Mistral Vibe as a runtime, against a fake `vibe-acp` on PATH: the ACP conversation the adapter
 * is supposed to have, asserted from both sides — what it sent (one logged JSON line per message,
 * requests and notifications apart) and what it made of the answers (the session's events).
 *
 * The fake answers the way the real agent does where that matters: `session/cancel` is a
 * notification and a *request* for it is "Method not found"; a turn's `usage` is the session's
 * own running total; the permission request is the agent asking the client.
 */
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  SessionNotFoundError,
  SessionUnavailableError,
  UnsupportedOptionError,
} from "@botiverse/oar";
import type { Event, RuntimeEventBody, Session } from "@botiverse/oar";
import { vibeRuntime } from "../src/vibe-cli";

const bins: string[] = [];
const dirs: string[] = [];

afterEach(() => {
  for (const dir of bins.splice(0))
    rmSync(dir, { recursive: true, force: true });
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

/** An ACP agent that answers the calls a host makes, and logs what it was sent. */
const AGENT = `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
const log = (row) => {
  if (process.env.VIBE_FAKE_LOG) fs.appendFileSync(process.env.VIBE_FAKE_LOG, JSON.stringify(row) + "\\n");
};
const out = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
if (process.argv.includes("--version")) {
  process.stdout.write("vibe-acp 3.1.5\\n");
  process.exit(0);
}
const SESSION = "sess-fake-1";
const lines = readline.createInterface({ input: process.stdin });
const waiting = new Map();
let asking = 900;
let turn;
let held;
let turns = 0;

const stopHold = () => {
  if (held !== undefined) {
    clearInterval(held);
    held = undefined;
  }
};

// The session's own counters, growing with every finished turn: what ACP reports.
const totals = () => {
  turns += 1;
  return { inputTokens: 100 * turns + 20, outputTokens: 10 * turns, cachedReadTokens: 20 * turns };
};

const finish = (id, stopReason) => {
  stopHold();
  out({ jsonrpc: "2.0", id, result: { stopReason, usage: totals() } });
  turn = undefined;
};

const updates = (sessionId) => {
  const send = (update) => out({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update } });
  send({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "Hel" } });
  send({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "lo" } });
  send({ sessionUpdate: "agent_thought_chunk", messageId: "r1", content: { type: "text", text: "thinking it over" } });
  send({ sessionUpdate: "tool_call", toolCallId: "c1", title: "bash: echo hi", rawInput: { command: "echo hi" }, _meta: { tool_name: "bash" } });
  send({ sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed", content: [{ type: "content", content: { type: "text", text: "hi\\n" } }] });
  send({ sessionUpdate: "usage_update", used: 100, size: 1000 });
};

const run = (id, sessionId) => {
  updates(sessionId);
  if (process.env.VIBE_FAKE_CRASH) process.exit(9);
  const release = process.env.VIBE_FAKE_HOLD;
  if (release !== undefined) {
    held = setInterval(() => {
      if (!fs.existsSync(release)) return;
      finish(id, "end_turn");
    }, 10);
    return;
  }
  finish(id, "end_turn");
};

lines.on("line", (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { return; }
  // The client's answer to one of ours.
  if (message.id !== undefined && message.method === undefined) {
    log({ answered: message.id, result: message.result });
    const next = waiting.get(message.id);
    waiting.delete(message.id);
    if (next) next(message.result);
    return;
  }
  if (message.id === undefined) {
    log({ notification: message.method, params: message.params });
    if (message.method === "session/cancel" && turn !== undefined) finish(turn, "cancelled");
    return;
  }
  log({ method: message.method, params: message.params });
  const id = message.id;
  const params = message.params || {};
  if (message.method === "initialize") {
    out({ jsonrpc: "2.0", id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [{ id: "browser-auth", name: "Sign in" }], agentInfo: { name: "@mistralai/mistral-vibe", title: "Mistral Vibe", version: "3.1.5" } } });
    return;
  }
  if (message.method === "session/new") {
    if (process.env.VIBE_FAKE_NO_MODELS) {
      out({ jsonrpc: "2.0", id, result: { sessionId: SESSION } });
      return;
    }
    out({ jsonrpc: "2.0", id, result: {
      sessionId: SESSION,
      modes: { currentModeId: "accept-edits", availableModes: [{ id: "ask", name: "Ask" }, { id: "auto-approve", name: "Auto Approve" }] },
      configOptions: [
        { id: "model", type: "select", currentValue: "mistral-large-4-0", options: [{ value: "mistral-large-4-0", name: "Mistral Large 4" }, { value: "zai-glm-5-3", name: "GLM 5.3" }] },
        { id: "thinking", type: "select", currentValue: "high", options: [{ value: "low", name: "Low" }, { value: "high", name: "High" }] },
      ],
    } });
    return;
  }
  if (message.method === "session/load") {
    if (process.env.VIBE_FAKE_MISSING) {
      out({ jsonrpc: "2.0", id, error: { code: -32602, message: "Session not found: " + params.sessionId } });
      return;
    }
    if (process.env.VIBE_FAKE_BUSY) {
      out({ jsonrpc: "2.0", id, error: { code: -31002, message: "Session is already open: " + params.sessionId } });
      return;
    }
    out({ jsonrpc: "2.0", id, result: {} });
    return;
  }
  if (message.method === "session/prompt") {
    turn = id;
    if (process.env.VIBE_FAKE_PERMISSION) {
      const ask = asking++;
      waiting.set(ask, (answer) => {
        log({ permission: answer });
        run(id, params.sessionId);
      });
      out({ jsonrpc: "2.0", id: ask, method: "session/request_permission", params: { sessionId: params.sessionId, options: [{ optionId: "allow_once", kind: "allow_once" }, { optionId: "allow_always", kind: "allow_always" }] } });
      return;
    }
    run(id, params.sessionId);
    return;
  }
  if (message.method === "session/cancel") {
    // The real agent registers this as a notification only.
    out({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
    return;
  }
  out({ jsonrpc: "2.0", id, result: {} });
});
`;

/** App-server fake: `turn/start` returns at once; the turn ends on `turn/completed`. */
const APP_SERVER = `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
const log = (row) => {
  if (process.env.VIBE_FAKE_LOG) fs.appendFileSync(process.env.VIBE_FAKE_LOG, JSON.stringify(row) + "\\n");
};
const out = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const SESSION = "sess-app-1";
const TURN = "turn-1";
const lines = readline.createInterface({ input: process.stdin });
let held;
let turnLive = false;

const stopHold = () => {
  if (held !== undefined) {
    clearInterval(held);
    held = undefined;
  }
};

const complete = () => {
  if (!turnLive) return;
  stopHold();
  turnLive = false;
  out({ jsonrpc: "2.0", method: "turn/completed", params: { turn: { id: TURN, status: "completed" } } });
};

lines.on("line", (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id !== undefined && message.method === undefined) return;
  if (message.id === undefined) {
    log({ notification: message.method, params: message.params });
    return;
  }
  log({ method: message.method, params: message.params });
  const id = message.id;
  if (message.method === "initialize") {
    out({ jsonrpc: "2.0", id, result: { serverInfo: { name: "vibe-app-server", version: "3.2.0" }, processId: process.pid } });
    return;
  }
  if (message.method === "session/start") {
    out({ jsonrpc: "2.0", id, result: { state: { session: { id: SESSION } } } });
    return;
  }
  if (message.method === "turn/start") {
    turnLive = true;
    out({ jsonrpc: "2.0", id, result: { turn: { id: TURN, status: "in_progress" } } });
    out({ jsonrpc: "2.0", method: "turn/started", params: { turn: { id: TURN, status: "in_progress" } } });
    const release = process.env.VIBE_FAKE_HOLD;
    if (release !== undefined) {
      held = setInterval(() => {
        if (!fs.existsSync(release)) return;
        complete();
      }, 10);
      return;
    }
    complete();
    return;
  }
  if (message.method === "turn/steer") {
    out({ jsonrpc: "2.0", id, result: { accepted: true } });
    return;
  }
  if (message.method === "turn/interrupt") {
    out({ jsonrpc: "2.0", id, result: {} });
    complete();
    return;
  }
  if (message.method === "session/stop") {
    stopHold();
    out({ jsonrpc: "2.0", id, result: { closed: true } });
    return;
  }
  out({ jsonrpc: "2.0", id, result: {} });
});
`;

function fake(script: string, name = "vibe-acp"): { bin: string; log: string } {
  const bin = mkdtempSync(join(tmpdir(), "vibe-bin-"));
  writeFileSync(join(bin, name), script, { mode: 0o755 });
  chmodSync(join(bin, name), 0o755);
  bins.push(bin);
  return { bin, log: join(bin, "log") };
}

function workdir(): string {
  const dir = mkdtempSync(join(tmpdir(), "vibe-cwd-"));
  dirs.push(dir);
  return dir;
}

async function withPath<T>(
  bin: string | undefined,
  body: () => Promise<T>,
  extra: NodeJS.ProcessEnv = {},
): Promise<T> {
  // The fake first, then the folder `node` itself lives in: the shebang needs one interpreter,
  // and nothing else of this machine's PATH may answer (a real vibe-acp would).
  const node = dirname(process.execPath);
  const path = bin === undefined ? node : `${bin}${delimiter}${node}`;
  const saved = new Map<string, string | undefined>();
  const put = (name: string, value: string | undefined) => {
    saved.set(name, process.env[name]);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  put("PATH", path);
  put("VIBE_FAKE_LOG", bin === undefined ? undefined : join(bin, "log"));
  for (const [name, value] of Object.entries(extra)) put(name, value);
  try {
    return await body();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

function rows(log: string): Record<string, unknown>[] {
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The requests it sent. */
function asked(log: string, method: string): Record<string, unknown>[] {
  return rows(log).filter((row) => row.method === method);
}

/** The notifications it sent. */
function notified(log: string, method: string): Record<string, unknown>[] {
  return rows(log).filter((row) => row.notification === method);
}

function until(done: () => boolean, timeoutMs = 2_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (!done()) return;
      clearInterval(timer);
      clearTimeout(giveUp);
      resolve();
    }, 10);
    const giveUp = setTimeout(() => {
      clearInterval(timer);
      reject(new Error("timed out"));
    }, timeoutMs);
    giveUp.unref();
  });
}

/** Everything a session said, as the events it was folded into. */
function watcher(session: Session): {
  readonly events: Event[];
  wait(kind: string, timeoutMs?: number): Promise<RuntimeEventBody>;
  count(kind: string): number;
} {
  const events: Event[] = [];
  session.events((event) => events.push(event));
  const kindOf = (event: Event): string | undefined =>
    (event as { kind?: string }).kind;
  return {
    events,
    count: (kind) => events.filter((event) => kindOf(event) === kind).length,
    wait: async (kind, timeoutMs) => {
      await until(() => kindOfOf(kind) !== undefined, timeoutMs);
      return events.find(
        (event) => kindOf(event) === kind,
      ) as unknown as RuntimeEventBody;
      function kindOfOf(wanted: string): RuntimeEventBody | undefined {
        return events.find((event) => kindOf(event) === wanted) as unknown as
          | RuntimeEventBody
          | undefined;
      }
    },
  };
}

async function found(bin: string) {
  return withPath(bin, async () => {
    const installation = await vibeRuntime.installation?.();
    if (installation?.kind !== "available") {
      throw new Error(`expected an installation, got ${installation?.kind}`);
    }
    return installation;
  });
}

describe("vibeRuntime", () => {
  it("finds no Mistral Vibe where PATH has none, and says what a build without ACP is", async () => {
    await withPath(undefined, async () => {
      expect(await vibeRuntime.installation?.()).toEqual({ kind: "not_found" });
    });
    const plain = fake(AGENT, "vibe");
    await withPath(plain.bin, async () => {
      const installation = await vibeRuntime.installation?.();
      expect(installation?.kind).toBe("unsupported");
      expect(JSON.stringify(installation)).toMatch(
        /no vibe-app-server or vibe-acp/i,
      );
    });
  });

  it("reads the version vibe-acp reports", async () => {
    const { bin } = fake(AGENT);
    expect(await found(bin)).toMatchObject({
      kind: "available",
      via: "executable",
      version: "3.1.5",
    });
  });

  it("lists the models and thinking levels a new session would be offered, and closes it", async () => {
    const { bin, log } = fake(AGENT);
    const installation = await found(bin);
    const listed = await withPath(bin, async () =>
      vibeRuntime.listModels?.(installation, { cwd: workdir() }),
    );
    expect(listed).toEqual({
      kind: "ok",
      models: [
        {
          id: "mistral-large-4-0",
          displayName: "Mistral Large 4",
          effortLevels: ["low", "high"],
          defaultEffort: "high",
          default: true,
        },
        {
          id: "zai-glm-5-3",
          displayName: "GLM 5.3",
          effortLevels: ["low", "high"],
          defaultEffort: "high",
        },
      ],
    });
    expect(asked(log, "session/close")).toHaveLength(1);
  });

  it("opens a session, asks for the bypass and gives the prompt over the protocol", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    const cwd = workdir();
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, { cwd });
      const seen = watcher(session);
      expect(session.id).toBe("sess-fake-1");
      expect((await session.prompt("ping")).kind).toBe("accepted");
      const ended = (await seen.wait("turn_ended")) as {
        outcome: { kind: string };
      };
      expect(ended.outcome.kind).toBe("completed");
      expect(asked(log, "session/new")[0]?.params).toMatchObject({
        cwd,
        mcpServers: [],
      });
      expect(asked(log, "session/prompt")[0]?.params).toMatchObject({
        sessionId: "sess-fake-1",
        prompt: [{ type: "text", text: "ping" }],
      });
      expect(asked(log, "session/set_mode")[0]?.params).toMatchObject({
        modeId: "auto-approve",
      });
      await session.dispose();
      expect(asked(log, "session/close")).toHaveLength(1);
    });
  });

  it("folds what the agent streams into one turn's events", async () => {
    const { bin } = fake(AGENT);
    const install = await found(bin);
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, { cwd: workdir() });
      const seen = watcher(session);
      await session.prompt("ping");
      await seen.wait("turn_ended");
      const kinds = seen.events
        .map((event) => (event as { kind?: string }).kind)
        .filter((kind) => kind !== undefined);
      expect(kinds).toContain("text_delta");
      expect(kinds).toContain("reasoning");
      expect(kinds).toContain("tool_call_started");
      expect(kinds).toContain("tool_call_ended");
      expect(kinds).toContain("usage");
      const text = seen.events
        .filter((event) => (event as { kind?: string }).kind === "text_delta")
        .map((event) => (event as unknown as { text: string }).text)
        .join("");
      expect(text).toBe("Hello");
      const tool = seen.events.find(
        (event) => (event as { kind?: string }).kind === "tool_call_started",
      ) as unknown as { tool: string; callId: string; input: string };
      expect(tool.tool).toBe("bash");
      expect(tool.input).toBe('{"command":"echo hi"}');
      const end = seen.events.find(
        (event) => (event as { kind?: string }).kind === "tool_call_ended",
      ) as unknown as {
        result: string;
        content: { type: string; text: string }[];
      };
      expect(end.result).toBe("ok");
      expect(end.content).toEqual([{ type: "text", text: "hi\n" }]);
      await session.dispose();
    });
  });

  it("adds a turn's usage to the session total only once, because ACP's is already the total", async () => {
    const { bin } = fake(AGENT);
    const install = await found(bin);
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, { cwd: workdir() });
      const seen = watcher(session);
      const tokens = () =>
        seen.events
          .filter((event) => (event as { kind?: string }).kind === "usage")
          .map(
            (event) =>
              (
                event as unknown as {
                  usage: { tokens?: { input: number; output: number } };
                }
              ).usage.tokens,
          )
          .filter((value) => value !== undefined)
          .at(-1);
      await session.prompt("one");
      await until(() => seen.count("turn_ended") === 1);
      expect(tokens()).toMatchObject({ input: 120, output: 10 });
      await session.prompt("two");
      await until(() => seen.count("turn_ended") === 2);
      // The fake's second answer reports 220, the session's own running total — not 120 + 220.
      expect(tokens()).toMatchObject({ input: 220, output: 20 });
      await session.dispose();
    });
  });

  it("takes the model and the thinking level from the config options the agent offers", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, {
        cwd: workdir(),
        model: "zai-glm-5-3",
        effort: "low",
      });
      const calls = asked(log, "session/set_config_option").map(
        (row) => row.params as { configId: string; value: string },
      );
      expect(calls).toEqual([
        { sessionId: "sess-fake-1", configId: "model", value: "zai-glm-5-3" },
        { sessionId: "sess-fake-1", configId: "thinking", value: "low" },
      ]);
      await session.dispose();
    });
  });

  it("refuses a model or a level the agent does not offer, rather than running another one", async () => {
    const { bin } = fake(AGENT);
    const install = await found(bin);
    await withPath(bin, async () => {
      await expect(
        vibeRuntime.session(install, { cwd: workdir(), model: "gpt-9" }),
      ).rejects.toBeInstanceOf(UnsupportedOptionError);
      await expect(
        vibeRuntime.session(install, { cwd: workdir(), effort: "maximal" }),
      ).rejects.toBeInstanceOf(UnsupportedOptionError);
    });
  });

  it("leaves the user's own permission mode alone when the host says inherit", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, {
        cwd: workdir(),
        nativePermissions: "inherit",
      });
      expect(asked(log, "session/set_mode")).toHaveLength(0);
      await session.dispose();
    });
  });

  it("carries the host's MCP servers into the session, on open and on resume", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    const servers = [
      {
        name: "board",
        command: "/usr/bin/node",
        args: ["shim.js"],
        env: { TOKEN: "t" },
      },
      {
        name: "host",
        type: "http" as const,
        url: "http://127.0.0.1:9/mcp",
        headers: { Authorization: "Bearer x" },
        origin: "serveMcpTools" as const,
      },
    ];
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, {
        cwd: workdir(),
        mcpServers: servers,
      });
      await session.dispose();
      const resumed = await vibeRuntime.session(install, {
        cwd: workdir(),
        resume: "saved",
        mcpServers: servers,
      });
      await resumed.dispose();
    });
    const sent = [
      ...asked(log, "session/new"),
      ...asked(log, "session/load"),
    ].map((row) => (row.params as { mcpServers: unknown }).mcpServers);
    expect(sent).toHaveLength(2);
    for (const list of sent) {
      expect(list).toEqual([
        {
          name: "board",
          command: "/usr/bin/node",
          args: ["shim.js"],
          env: [{ name: "TOKEN", value: "t" }],
        },
        {
          type: "http",
          name: "host",
          url: "http://127.0.0.1:9/mcp",
          headers: [{ name: "Authorization", value: "Bearer x" }],
        },
      ]);
    }
  });

  it("continues a saved conversation by the id it was told, and says what a missing one is", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, {
        cwd: workdir(),
        resume: "saved-session",
      });
      expect(session.id).toBe("saved-session");
      expect(asked(log, "session/load")[0]?.params).toMatchObject({
        sessionId: "saved-session",
      });
      expect(asked(log, "session/new")).toHaveLength(0);
      await session.dispose();
    });
    const cwd = workdir();
    await withPath(
      bin,
      async () => {
        await expect(
          vibeRuntime.session(install, { cwd, resume: "gone" }),
        ).rejects.toBeInstanceOf(SessionNotFoundError);
      },
      { VIBE_FAKE_MISSING: "1" },
    );
    await withPath(
      bin,
      async () => {
        await expect(
          vibeRuntime.session(install, { cwd, resume: "held" }),
        ).rejects.toBeInstanceOf(SessionUnavailableError);
      },
      { VIBE_FAKE_BUSY: "1" },
    );
  });

  it("refuses what it cannot honor before anything starts, and lets the defaults pass", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    await withPath(bin, async () => {
      await expect(
        vibeRuntime.session(install, {
          cwd: workdir(),
          appendSystemPrompt: "be brief",
        }),
      ).rejects.toBeInstanceOf(UnsupportedOptionError);
      await expect(
        vibeRuntime.session(install, {
          cwd: workdir(),
          launchArgs: ["--dangerously-skip-permissions"],
        }),
      ).rejects.toBeInstanceOf(UnsupportedOptionError);
      expect(rows(log)).toHaveLength(0);
      // `false` is what the contract calls "omission", not a refusal.
      const session = await vibeRuntime.session(install, {
        cwd: workdir(),
        goals: false,
        endTurnProcessesOnAbort: false,
      });
      await session.dispose();
    });
  });

  it("answers a permission request with yes, and never waits for a person", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    await withPath(
      bin,
      async () => {
        const session = await vibeRuntime.session(install, { cwd: workdir() });
        const seen = watcher(session);
        await session.prompt("do it");
        await seen.wait("turn_ended");
        const answer = rows(log).find((row) => row.permission !== undefined);
        expect(answer?.permission).toMatchObject({
          outcome: { outcome: "selected", optionId: "allow_always" },
        });
        await session.dispose();
      },
      { VIBE_FAKE_PERMISSION: "1" },
    );
  });

  it("stops a running turn with the protocol's notification, and the session goes on", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    const release = join(workdir(), "release");
    await withPath(
      bin,
      async () => {
        const session = await vibeRuntime.session(install, { cwd: workdir() });
        const seen = watcher(session);
        await session.prompt("slow one");
        const began = Date.now();
        expect((await session.abort()).kind).toBe("accepted");
        const ended = (await seen.wait("turn_ended")) as {
          outcome: { kind: string };
        };
        expect(ended.outcome.kind).toBe("aborted");
        // Cancelled by the agent answering its own prompt, not by the 5 s kill.
        expect(Date.now() - began).toBeLessThan(2_000);
        expect(notified(log, "session/cancel")).toHaveLength(1);
        expect(asked(log, "session/cancel")).toHaveLength(0);
        // The process is still there: a second turn runs in the same session.
        writeFileSync(release, "go");
        await session.prompt("after the stop");
        await until(() => seen.count("turn_ended") === 2, 5_000);
        const outcome = (
          seen.events.filter(
            (event) => (event as { kind?: string }).kind === "turn_ended",
          ) as unknown as { outcome: { kind: string } }[]
        ).at(-1)?.outcome;
        expect(outcome?.kind).toBe("completed");
        await session.dispose();
      },
      { VIBE_FAKE_HOLD: release },
    );
  }, 30_000);

  it("does not let a second abort leave a timer that ends the next turn", async () => {
    const { bin } = fake(AGENT);
    const install = await found(bin);
    const release = join(workdir(), "release");
    await withPath(
      bin,
      async () => {
        const session = await vibeRuntime.session(install, { cwd: workdir() });
        const seen = watcher(session);
        await session.prompt("first");
        expect((await session.abort()).kind).toBe("accepted");
        // A second stop while the first is in flight: accepted or nothing left to stop, never a
        // timer left behind for the turn after this one.
        await session.abort();
        await until(() => seen.count("turn_ended") === 1);
        // A turn that outlives the first abort's grace period: a leaked timer would kill it.
        await session.prompt("second");
        await new Promise((resolve) => setTimeout(resolve, 5_200));
        writeFileSync(release, "go");
        await until(() => seen.count("turn_ended") === 2, 5_000);
        const outcome = (
          seen.events.filter(
            (event) => (event as { kind?: string }).kind === "turn_ended",
          ) as unknown as { outcome: { kind: string } }[]
        ).at(-1)?.outcome;
        expect(outcome?.kind).toBe("completed");
        await session.dispose();
      },
      { VIBE_FAKE_HOLD: release },
    );
  }, 30_000);

  it("holds queued input as its own turn, and lets it be taken back before it is sent", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    const release = join(workdir(), "release");
    await withPath(
      bin,
      async () => {
        const session = await vibeRuntime.session(install, { cwd: workdir() });
        const seen = watcher(session);
        await session.prompt("first");
        const id = "11111111-1111-4111-8111-111111111111";
        expect((await session.queue("second", { inputId: id })).kind).toBe(
          "accepted",
        );
        expect((await session.withdraw?.(id))?.kind).toBe("accepted");
        expect((await session.withdraw?.(id))?.kind).toBe("rejected");
        writeFileSync(release, "go");
        await until(() => seen.count("turn_ended") === 1);
        // Nothing was dispatched after the turn: the queued input was taken back.
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(asked(log, "session/prompt")).toHaveLength(1);
        await session.dispose();
      },
      { VIBE_FAKE_HOLD: release },
    );
  });

  it("dispatches held input as its own prompt, recorded after the queue it answers", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    const release = join(workdir(), "release");
    await withPath(
      bin,
      async () => {
        const session = await vibeRuntime.session(install, { cwd: workdir() });
        const seen = watcher(session);
        await session.prompt("first");
        const id = "22222222-2222-4222-8222-222222222222";
        expect((await session.queue("second", { inputId: id })).kind).toBe(
          "accepted",
        );
        writeFileSync(release, "go");
        await until(() => seen.count("turn_ended") === 2, 5_000);
        const prompts = asked(log, "session/prompt").map(
          (row) =>
            (row.params as { prompt: { text: string }[] }).prompt[0]?.text,
        );
        expect(prompts).toEqual(["first", "second"]);
        // The queue's own request comes before the prompt that dispatches it.
        const requests = session
          .records()
          .filter((record) => record.kind === "request")
          .map((record) => record.body as { kind: string });
        const queued = requests.findIndex((body) => body.kind === "queue");
        const drained = requests.findIndex(
          (body, index) => body.kind === "prompt" && index > queued,
        );
        expect(queued).toBeGreaterThanOrEqual(0);
        expect(drained).toBeGreaterThan(queued);
        await session.dispose();
      },
      { VIBE_FAKE_HOLD: release },
    );
  }, 30_000);

  it("takes a prompt an observer sends once the runtime has ended the turn", async () => {
    const { bin } = fake(AGENT);
    const install = await found(bin);
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, { cwd: workdir() });
      let again: Promise<{ kind: string }> | undefined;
      session.events((event) => {
        if ((event as { kind?: string }).kind !== "turn_ended") return;
        if (again !== undefined) return;
        again = session.prompt("again") as unknown as Promise<{
          kind: string;
        }>;
      });
      await session.prompt("first");
      await until(() => again !== undefined);
      // `status()` says idle here, so the answer may not be `busy`.
      expect((await again)?.kind).toBe("accepted");
      await session.dispose();
    });
  });

  it("ends a turn the agent dies under, and says so", async () => {
    const { bin } = fake(AGENT);
    const install = await found(bin);
    await withPath(
      bin,
      async () => {
        const session = await vibeRuntime.session(install, { cwd: workdir() });
        const seen = watcher(session);
        await session.prompt("crash on me");
        const ended = (await seen.wait("turn_ended")) as {
          outcome: { kind: string; failure?: string };
        };
        expect(ended.outcome).toMatchObject({
          kind: "failed",
          failure: "runtime_exited",
        });
        expect((await session.prompt("after")).kind).toBe("rejected");
        await session.dispose();
      },
      { VIBE_FAKE_CRASH: "1" },
    );
  });

  it("keeps model and effort off session/resume and writes them once the session is open", async () => {
    const { bin, log } = fake(APP_SERVER, "vibe-app-server");
    const install = await found(bin);
    const cwd = workdir();
    await withPath(bin, async () => {
      const started = await vibeRuntime.session(install, {
        cwd,
        model: "devstral",
        effort: "low",
      });
      await started.dispose();
      const resumed = await vibeRuntime.session(install, {
        cwd,
        resume: "saved-session",
        model: "devstral",
        effort: "low",
      });
      expect(resumed.id).toBe("saved-session");
      await resumed.dispose();
    });
    expect(asked(log, "session/start")[0]?.params).toMatchObject({
      sessionOnly: true,
      model: "devstral",
      reasoningEffort: "low",
    });
    const resume = asked(log, "session/resume")[0]?.params as Record<
      string,
      unknown
    >;
    expect(resume.sessionId).toBe("saved-session");
    expect(resume.agentConfig).toMatchObject({ cwd });
    expect(resume).not.toHaveProperty("sessionOnly");
    expect(resume).not.toHaveProperty("model");
    expect(resume).not.toHaveProperty("reasoningEffort");
    expect(asked(log, "config/model/write").map((row) => row.params)).toEqual([
      {
        sessionId: "sess-app-1",
        modelAlias: "devstral",
        reasoningEffort: "low",
        sessionOnly: true,
      },
      {
        sessionId: "saved-session",
        modelAlias: "devstral",
        reasoningEffort: "low",
        sessionOnly: true,
      },
    ]);
  });

  it("prefers vibe-app-server and steers a running turn with turn/steer", async () => {
    const { bin, log } = fake(APP_SERVER, "vibe-app-server");
    const install = await found(bin);
    expect(install).toMatchObject({
      kind: "available",
      via: "executable",
      version: "3.2.0",
    });
    expect(basename(install.via === "executable" ? install.command : "")).toBe(
      "vibe-app-server",
    );
    const release = join(workdir(), "release");
    await withPath(
      bin,
      async () => {
        const session = await vibeRuntime.session(install, { cwd: workdir() });
        expect(session.steer).toBeTypeOf("function");
        const seen = watcher(session);
        expect((await session.prompt("hold this")).kind).toBe("accepted");
        await until(() => asked(log, "turn/start").length === 1);
        expect((await session.steer!("mid-turn")).kind).toBe("accepted");
        expect(asked(log, "turn/steer")[0]?.params).toMatchObject({
          sessionId: "sess-app-1",
          expectedTurnId: "turn-1",
          message: [{ type: "text", text: "mid-turn" }],
        });
        writeFileSync(release, "go");
        const ended = (await seen.wait("turn_ended", 5_000)) as {
          outcome: { kind: string };
        };
        expect(ended.outcome.kind).toBe("completed");
        await session.dispose();
        expect(asked(log, "session/stop")).toHaveLength(1);
        expect(asked(log, "session/close")).toHaveLength(0);
      },
      { VIBE_FAKE_HOLD: release },
    );
  }, 30_000);
});
