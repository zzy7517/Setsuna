/*
 * Mistral Vibe as a runtime, against a fake `vibe-acp` on PATH: the ACP conversation the adapter
 * is supposed to have, asserted from both sides — what it asked (one logged JSON line per
 * request), and what it made of the answers (the session's events and its own records).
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
import { delimiter, dirname, join } from "node:path";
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

/** An ACP agent that answers the four calls a host makes, and logs what it was asked. */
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
let turn = undefined;
let held = undefined;

const updates = (sessionId) => {
  out({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "Hel" } } } });
  out({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "lo" } } } });
  out({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_thought_chunk", messageId: "r1", content: { type: "text", text: "thinking it over" } } } });
  out({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "tool_call", toolCallId: "c1", title: "bash: echo hi", rawInput: { command: "echo hi" }, _meta: { tool_name: "file_system.bash" } } } });
  out({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed", content: [{ type: "content", content: { type: "text", text: "hi\\n" } }] } } });
  out({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "usage_update", used: 100, size: 1000 } } });
};

const finish = (id, sessionId, stopReason) => {
  if (held !== undefined) {
    clearInterval(held);
    held = undefined;
  }
  out({ jsonrpc: "2.0", id, result: { stopReason, usage: { inputTokens: 120, outputTokens: 8, cachedReadTokens: 20 } } });
  turn = undefined;
};

const run = (id, sessionId, cancelReason) => {
  updates(sessionId);
  const hold = process.env.VIBE_FAKE_HOLD;
  if (hold !== undefined) {
    held = setInterval(() => {
      if (!fs.existsSync(hold)) return;
      finish(id, sessionId, cancelReason ?? "end_turn");
    }, 10);
    return;
  }
  finish(id, sessionId, cancelReason ?? "end_turn");
};

lines.on("line", (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id !== undefined && message.method === undefined) {
    log({ answered: message.id, result: message.result });
    const next = waiting.get(message.id);
    waiting.delete(message.id);
    if (next) next(message.result);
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
    if (turn !== undefined) finish(turn, params.sessionId, "cancelled");
    out({ jsonrpc: "2.0", id, result: {} });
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

function asked(log: string, method: string): Record<string, unknown>[] {
  return rows(log).filter((row) => row.method === method);
}

export function until(done: () => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (!done()) return;
      clearInterval(timer);
      resolve();
    }, 10);
    setTimeout(() => {
      clearInterval(timer);
      reject(new Error("timed out"));
    }, 2_000).unref();
  });
}

/** Everything a session said, as the events it was folded into. */
function watcher(session: Session): {
  readonly events: Event[];
  wait(kind: RuntimeEventBody["kind"]): Promise<RuntimeEventBody>;
} {
  const events: Event[] = [];
  session.events((event) => events.push(event));
  return {
    events,
    wait: async (kind) => {
      await until(() =>
        events.some(
          (event) =>
            "kind" in event && (event as { kind: string }).kind === kind,
        ),
      );
      const found = events.find(
        (event) => "kind" in event && (event as { kind: string }).kind === kind,
      );
      return found as unknown as RuntimeEventBody;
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
      expect(JSON.stringify(installation)).toMatch(/no vibe-acp/);
    });
  });

  it("reads the version vibe-acp reports", async () => {
    const { bin } = fake(AGENT);
    const installation = await found(bin);
    expect(installation).toMatchObject({
      kind: "available",
      via: "executable",
      version: "3.1.5",
    });
  });

  it("lists the models and thinking levels a new session would be offered", async () => {
    const { bin } = fake(AGENT);
    const installation = await found(bin);
    const listed = await vibeRuntime.listModels?.(installation, {
      cwd: workdir(),
    });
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
    const cwd = workdir();
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, { cwd });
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
      ) as unknown as { tool: string; callId: string };
      expect(tool.tool).toBe("file_system.bash");
      const end = seen.events.find(
        (event) => (event as { kind?: string }).kind === "tool_call_ended",
      ) as unknown as {
        result: string;
        content: { type: string; text: string }[];
      };
      expect(end.result).toBe("ok");
      expect(end.content).toEqual([{ type: "text", text: "hi\n" }]);
      const usage = seen.events
        .filter((event) => (event as { kind?: string }).kind === "usage")
        .map(
          (event) =>
            event as unknown as {
              usage: {
                tokens?: { input: number; output: number; cacheRead: number };
                context?: { tokens: number; contextWindow: number };
              };
            },
        )
        .find((event) => event.usage.tokens !== undefined) as unknown as {
        usage: {
          tokens?: { input: number; output: number };
          context?: { tokens: number; contextWindow: number };
        };
      };
      expect(usage.usage.tokens).toEqual({
        input: 120,
        output: 8,
        cacheRead: 20,
      });
      await session.dispose();
    });
  });

  it("applies the model and the thinking level as the config options the agent offers", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    const cwd = workdir();
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, {
        cwd,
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

  it("refuses a model the agent does not offer, rather than running another one", async () => {
    const { bin } = fake(AGENT);
    const install = await found(bin);
    const cwd = workdir();
    await withPath(bin, async () => {
      await expect(
        vibeRuntime.session(install, { cwd, model: "gpt-9" }),
      ).rejects.toBeInstanceOf(UnsupportedOptionError);
    });
  });

  it("leaves the user's own permission mode alone when the host says inherit", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    const cwd = workdir();
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, {
        cwd,
        nativePermissions: "inherit",
      });
      expect(asked(log, "session/set_mode")).toHaveLength(0);
      await session.dispose();
    });
  });

  it("continues a saved conversation by the id it was told, and says what a missing one is", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    const cwd = workdir();
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, {
        cwd,
        resume: "saved-session",
      });
      expect(session.id).toBe("saved-session");
      expect(asked(log, "session/load")[0]?.params).toMatchObject({
        sessionId: "saved-session",
        cwd,
      });
      expect(asked(log, "session/new")).toHaveLength(0);
      await session.dispose();
    });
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

  it("refuses what it cannot honor before anything starts", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    await withPath(bin, async () => {
      await expect(
        vibeRuntime.session(install, {
          cwd: workdir(),
          appendSystemPrompt: "be brief",
        }),
      ).rejects.toBeInstanceOf(UnsupportedOptionError);
      expect(rows(log)).toHaveLength(0);
    });
  });

  it("answers a permission request with yes, and never waits for a person", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    const cwd = workdir();
    await withPath(
      bin,
      async () => {
        const session = await vibeRuntime.session(install, { cwd });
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

  it("stops a running turn through the protocol, and calls it aborted", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    const cwd = workdir();
    const release = join(workdir(), "release");
    await withPath(
      bin,
      async () => {
        const session = await vibeRuntime.session(install, { cwd });
        const seen = watcher(session);
        await session.prompt("slow one");
        expect((await session.abort()).kind).toBe("accepted");
        const ended = (await seen.wait("turn_ended")) as {
          outcome: { kind: string };
        };
        expect(ended.outcome.kind).toBe("aborted");
        expect(asked(log, "session/cancel")).toHaveLength(1);
        await session.dispose();
      },
      { VIBE_FAKE_HOLD: release },
    );
  });

  it("holds queued input as its own turn, and lets it be taken back", async () => {
    const { bin, log } = fake(AGENT);
    const install = await found(bin);
    const cwd = workdir();
    await withPath(bin, async () => {
      const session = await vibeRuntime.session(install, { cwd });
      const seen = watcher(session);
      await session.prompt("first");
      expect(
        (
          await session.queue("second", {
            inputId: "11111111-1111-4111-8111-111111111111",
          })
        ).kind,
      ).toBe("accepted");
      await until(() => asked(log, "session/prompt").length >= 1);
      await seen.wait("turn_ended");
      await until(() => asked(log, "session/prompt").length >= 2);
      const prompts = asked(log, "session/prompt").map(
        (row) => (row.params as { prompt: { text: string }[] }).prompt[0]?.text,
      );
      expect(prompts).toEqual(["first", "second"]);
      await session.dispose();
    });
  });
});
