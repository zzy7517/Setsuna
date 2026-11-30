/*
 * Mistral Vibe (`vibe-acp`) as one oar runtime, spoken to over ACP. The protocol is the vendor's
 * own host interface — `session/new` answers with the session id and the choices it offers,
 * `session/prompt` streams the turn back, `session/load` continues a saved conversation — so this
 * file is a translation, not a parser: no CLI flags to guess, no temporary home to arrange, and
 * the agent's tools (the session's MCP servers included) are a `session/new` parameter.
 *
 * One child process per session, outliving its turns: a turn is one `session/prompt`, stopped with
 * `session/cancel`, and the process is let go when the host releases the session. What the agent
 * asks of the client mid-turn (a permission request) is answered yes: oar's rule is that a session
 * runs YOLO unless the host asked otherwise (docs/spec, `contracts/session-options.d.ts`).
 */
import {
  defineRuntime,
  SessionNotFoundError,
  SessionUnavailableError,
  UnsupportedOptionError,
  type AdapterSession,
  type AvailableInstallation,
  type InstallationSnapshot,
  type ListModelsOptions,
  type ListModelsResult,
  type McpServer,
  type ModelEntry,
  type ResponseBody,
  type Session,
  type SessionOpenContext,
  type SessionOptions,
  type RuntimeEventBody,
  type ToolOutputPart,
  type TurnOutcome,
} from "@botiverse/oar";
import {
  createSessionKernel,
  sealSession,
  withdrawHeld,
  type HeldInput,
  type SessionKernel,
} from "@botiverse/oar/kernel";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
  AcpAgent,
  AcpError,
  array,
  asObject,
  number,
  string,
} from "./acp/client";

const COMMAND = "vibe-acp";
/** The plain CLI, looked for only to word the sentence a missing ACP entry point gets. */
const PLAIN = "vibe";
const VERSION_MS = 10_000;
const INIT_MS = 20_000;
const OPEN_MS = 60_000;
const MODELS_MS = 45_000;
const CLOSE_MS = 5_000;
/** How long a cancelled turn may take to end before the process is made to stop. */
const ABORT_GRACE_MS = 5_000;

/** An input held for a later turn: what to send, under the id its queue request carried. */
interface Held extends HeldInput {
  readonly input: string;
}

const REFUSED = {
  systemPrompt: "Mistral Vibe has no system prompt of the host's",
  appendSystemPrompt: "Mistral Vibe cannot append to its own instructions",
  name: "Mistral Vibe names its sessions itself",
  serviceTier: "Mistral Vibe has no service tier",
  serviceTierFallback: "Mistral Vibe has no service tier",
  outputSchema: "Mistral Vibe has no output schema",
  goals: "Mistral Vibe has no goal channel",
  fork: "its ACP fork is not the host's fork",
  additionalDirectories: "Mistral Vibe sessions use one workspace",
  launchArgs: "Mistral Vibe's argv is fixed by this runtime",
  disallowedTools: "Mistral Vibe cannot disable individual tools",
  userQuestions: "Mistral Vibe has no host question channel",
  userConfiguration: "Mistral Vibe sessions keep the user's own configuration",
  modelRequests: "Mistral Vibe reports no provider requests",
  endTurnProcessesOnAbort:
    "Mistral Vibe decides what a cancelled turn leaves running",
  nativeMemoryDefault: "Mistral Vibe has no memory setting to default",
  sessionLogUpload: "Mistral Vibe uploads no session log",
} as const;

type RefusedKey = keyof typeof REFUSED;

export const vibeRuntime = defineRuntime(
  {
    id: "vibe",
    brand: { name: "Mistral Vibe", icon: null },
    refusedSessionOptions: REFUSED,
    sessionCapabilities: () => ({
      images: false,
      // oar's `http` is ACP's streamable HTTP; Vibe answers with tools either way.
      mcpTransports: ["stdio", "http"],
      // `usage_update` carries the native fullness and window at every step of a turn.
      contextUsage: { tokens: true, contextWindow: true },
    }),
    installation,
    listModels,
    session: openSession,
  },
  { execution: "process" },
);

function installation(): Promise<InstallationSnapshot> {
  const command = findCommand(process.env, COMMAND);
  if (command === undefined) {
    const plain = findCommand(process.env, PLAIN);
    return Promise.resolve(
      plain === undefined
        ? { kind: "not_found" }
        : {
            kind: "unsupported",
            code: "dependency_missing",
            reason: `Mistral Vibe is installed at ${plain}, but this build has no ${COMMAND}: ACP mode is what a host drives`,
          },
    );
  }
  return readVersion(command).then((version) => ({
    kind: "available",
    via: "executable",
    command,
    ...(version === undefined ? {} : { version }),
  }));
}

/**
 * The models a session would be offered, read from a session: ACP has no list of its own, and
 * `session/new` answers with the model and thinking menus it would start with. Nothing is
 * persisted (a session Vibe opened and never used is not saved) and no model is called.
 */
async function listModels(
  found: AvailableInstallation,
  options?: ListModelsOptions,
): Promise<ListModelsResult> {
  const command = executable(found);
  const cwd = options?.cwd ?? tmpdir();
  const agent = AcpAgent.start({ command, cwd, env: process.env });
  try {
    await agent.request("initialize", handshake(), INIT_MS);
    const answer = asObject(
      await agent.request("session/new", { cwd, mcpServers: [] }, MODELS_MS),
    );
    const opened = optionsOf(answer);
    const models = modelsOf(opened);
    await close(agent, string(answer?.sessionId));
    return { kind: "ok", models };
  } catch (error) {
    await agent.close();
    const detail = messageOf(error);
    if (/api key|not signed in|login required/i.test(detail)) {
      return { kind: "unauthenticated", detail };
    }
    throw error;
  }
}

async function openSession(
  found: AvailableInstallation,
  options: SessionOptions,
  context?: SessionOpenContext,
): Promise<Session> {
  refuse(options);
  const cwd = options.cwd;
  if (cwd === undefined || cwd === "") {
    throw new Error("Mistral Vibe needs a working directory");
  }
  const command = executable(found);
  const agent = AcpAgent.start({
    command,
    cwd,
    env: childEnv(process.env, options.env),
  });
  try {
    await agent.request("initialize", handshake(), INIT_MS);
    const servers = (options.mcpServers ?? []).map(mcpEntryOf);
    const resume =
      options.resume === undefined ? undefined : checkedResume(options.resume);
    let answer: Record<string, unknown> | undefined;
    try {
      answer = asObject(
        await agent.request(
          resume === undefined ? "session/new" : "session/load",
          resume === undefined
            ? { cwd, mcpServers: servers }
            : { sessionId: resume, cwd, mcpServers: servers },
          OPEN_MS,
        ),
      );
    } catch (error) {
      throw openFailure(error, resume);
    }
    const id = resume ?? string(answer?.sessionId);
    if (id === undefined) {
      throw new Error(`${COMMAND} opened no session`);
    }
    await applyOptions(agent, id, options, optionsOf(answer));
    return startSession({
      id,
      command,
      cwd,
      agent,
      context,
      ...(options.retainedBytes === undefined
        ? {}
        : { retainedBytes: options.retainedBytes }),
    });
  } catch (error) {
    await agent.close();
    throw error;
  }
}

/**
 * The choices a session offers, applied as the host asked for them. A value the agent does not
 * offer rejects the open: oar never opens a session that quietly runs on another model or
 * another thinking level than the one asked for.
 */
async function applyOptions(
  agent: AcpAgent,
  sessionId: string,
  options: SessionOptions,
  reported: Options,
): Promise<void> {
  // What oar calls YOLO is one of Vibe's own modes; `inherit` leaves the user's choice alone.
  if (options.nativePermissions !== "inherit") {
    await agent
      .request(
        "session/set_mode",
        { sessionId, modeId: "auto-approve" },
        CLOSE_MS,
      )
      .catch(() => undefined);
  }
  if (options.model !== undefined && options.model !== "") {
    await setOption(
      agent,
      sessionId,
      reported,
      "model",
      options.model,
      "model",
    );
  }
  if (options.effort !== undefined) {
    await setOption(
      agent,
      sessionId,
      reported,
      "thinking",
      options.effort,
      "effort",
    );
  }
}

async function setOption(
  agent: AcpAgent,
  sessionId: string,
  reported: Options,
  configId: string,
  value: string,
  option: "model" | "effort",
): Promise<void> {
  const choice = reported.options.find((entry) => entry.id === configId);
  if (choice === undefined) {
    throw new UnsupportedOptionError(
      option,
      `Mistral Vibe reports no ${configId} choice for this session`,
    );
  }
  if (choice.values.length > 0 && !choice.values.includes(value)) {
    throw new UnsupportedOptionError(
      option,
      `Mistral Vibe offers ${choice.values.join(", ")}, not ${value}`,
    );
  }
  await agent.request(
    "session/set_config_option",
    { sessionId, configId, value },
    CLOSE_MS,
  );
}

function startSession(ready: {
  id: string;
  command: string;
  cwd: string;
  agent: AcpAgent;
  context: SessionOpenContext | undefined;
  retainedBytes?: number;
}): Session {
  const kernel = createSessionKernel(ready.id, undefined, ready.retainedBytes);
  if (ready.context !== undefined) kernel.opened(ready.context);
  const live = new Live(kernel, ready);
  return sealSession(live.adapter());
}

/** One open conversation: a child process, and the turns given to it. */
class Live {
  #turn = false;
  #ended = false;
  #aborted = false;
  #disposed = false;
  #generation = 0;
  #held: Held[] = [];
  #grace: NodeJS.Timeout | undefined;
  #spent = { input: 0, output: 0, cacheRead: 0 };
  #context: { tokens: number; window: number } | undefined;

  constructor(
    private readonly kernel: SessionKernel,
    private readonly ready: {
      id: string;
      command: string;
      cwd: string;
      agent: AcpAgent;
    },
  ) {
    ready.agent.onEvent((method, params) => this.#event(method, params));
    ready.agent.onCall((method, params) => this.#call(method, params));
    void ready.agent.exit().then(({ code }) => this.#exit(code));
  }

  adapter(): AdapterSession {
    return {
      id: this.ready.id,
      capabilities: {
        queue: { durable: false },
        attribution: "none",
        images: false,
      },
      prompt: (input, options) =>
        this.kernel.control(
          {
            kind: "prompt",
            input,
            ...(options?.inputId === undefined
              ? {}
              : { inputId: options.inputId }),
            ...(options?.images === undefined
              ? {}
              : { images: options.images }),
            ...(options?.origin === undefined
              ? {}
              : { origin: options.origin }),
          },
          () => this.#begin(input, options?.images),
        ),
      queue: (input, options) => this.#queued(input, options),
      withdraw: (inputId) =>
        this.kernel.control({ kind: "withdraw", inputId }, () =>
          withdrawHeld(this.#held, inputId),
        ),
      abort: () =>
        this.kernel.control({ kind: "abort" }, () => {
          if (!this.#turn) {
            return {
              kind: "rejected",
              code: "no_active_turn",
              reason: "nothing is running",
            };
          }
          this.#aborted = true;
          // The protocol's own stop is a notification (`session/cancel` has no answer to wait
          // for), and the turn ends by answering its `session/prompt` with `cancelled`. A turn
          // that will not take it is a process to end — once, and only for this turn.
          this.ready.agent.notify("session/cancel", {
            sessionId: this.ready.id,
          });
          this.#clearGrace();
          this.#grace = setTimeout(() => {
            this.#grace = undefined;
            if (this.#turn) this.ready.agent.kill();
          }, ABORT_GRACE_MS);
          this.#grace.unref();
          return { kind: "accepted" };
        }),
      rawEvents: (observer, cursor) => this.kernel.rawEvents(observer, cursor),
      records: () => this.kernel.records(),
      graph: () => this.kernel.graph(),
      dispose: () =>
        this.kernel.dispose(async () => {
          this.#disposed = true;
          this.#clearGrace();
          await close(this.ready.agent, this.ready.id);
        }),
    };
  }

  #begin(input: string, images?: readonly { path: string }[]): ResponseBody {
    if ((images?.length ?? 0) > 0) {
      return {
        kind: "rejected",
        code: "unsupported",
        reason: "Mistral Vibe takes no images from this host yet",
      };
    }
    if (this.#turn) {
      return {
        kind: "rejected",
        code: "busy",
        reason: "a turn is already running",
      };
    }
    if (this.ready.agent.exited) {
      return {
        kind: "rejected",
        code: "error",
        reason: "the agent is gone",
      };
    }
    this.#turn = true;
    this.#ended = false;
    this.#aborted = false;
    const generation = ++this.#generation;
    void this.ready.agent
      .request("session/prompt", {
        sessionId: this.ready.id,
        prompt: [{ type: "text", text: input }],
      })
      .then(
        (answer) => this.#completed(asObject(answer)),
        (error) => this.#failed(error),
      )
      .finally(() => {
        // A prompt a `turn_ended` observer started has its own generation: this turn's cleanup
        // must not end that one or drain the queue under it.
        if (generation !== this.#generation) return;
        this.#turn = false;
        this.#clearGrace();
        if (!this.#disposed) this.#drain();
      });
    return { kind: "accepted" };
  }

  /**
   * A queue request, and a drain behind the answer it was given: the prompt a drain records must
   * come after the queue it answers, or the stream would read the other way round.
   */
  #queued(
    input: string,
    options: Parameters<AdapterSession["queue"]>[1],
  ): ReturnType<AdapterSession["queue"]> {
    return this.kernel
      .control(
        {
          kind: "queue",
          input,
          ...(options?.inputId === undefined
            ? {}
            : { inputId: options.inputId }),
        },
        () => {
          if ((options?.images?.length ?? 0) > 0) {
            return {
              kind: "rejected",
              code: "unsupported",
              reason: "Mistral Vibe takes no images from this host yet",
            };
          }
          this.#held.push({
            input,
            ...(options?.inputId === undefined
              ? {}
              : { inputId: options.inputId }),
          });
          return { kind: "accepted", queued: "adapter" };
        },
      )
      .then((answer) => {
        if (answer.response.body.kind === "accepted" && !this.#turn) {
          void this.#drain();
        }
        return answer;
      });
  }

  /**
   * A held input becomes a turn of its own, recorded as the prompt it is: oar says a queue the
   * adapter holds is dispatched as a new prompt carrying the input's identity, never as a second
   * answer to the queue request.
   */
  #drain(): void {
    if (this.#disposed || this.#turn) return;
    const next = this.#held.shift();
    if (next === undefined) return;
    void this.kernel
      .control(
        {
          kind: "prompt",
          input: next.input,
          ...(next.inputId === undefined ? {} : { inputId: next.inputId }),
        },
        () => {
          const taken = this.#begin(next.input);
          // A turn that never started leaves the input where it was.
          if (taken.kind === "rejected") this.#held.unshift(next);
          return taken;
        },
        // A drain has no caller to answer: the turn's own outcome is what the stream says.
      )
      .catch(() => undefined);
  }

  /** The runtime's own report that a turn is over, in ACP's words. */
  #completed(answer: Record<string, unknown> | undefined): void {
    if (answer !== undefined) this.#noteUsage(answer);
    const stop = string(answer?.stopReason) ?? "end_turn";
    this.#finish(
      this.#aborted || stop === "cancelled"
        ? { kind: "aborted" }
        : stop === "end_turn"
          ? { kind: "completed" }
          : stop === "refusal"
            ? {
                kind: "failed",
                failure: "model_refused",
                reason: "the model refused",
              }
            : stop === "max_tokens" || stop === "max_turn_requests"
              ? {
                  kind: "failed",
                  failure: "limit_reached",
                  reason: `Mistral Vibe stopped the turn: ${stop}`,
                }
              : {
                  kind: "failed",
                  failure: "unknown",
                  reason: `Mistral Vibe stopped the turn: ${stop}`,
                },
    );
  }

  #failed(error: unknown): void {
    if (this.#ended) return;
    if (this.#aborted) {
      this.#finish({ kind: "aborted" });
      return;
    }
    const reason = messageOf(error);
    const detail = this.ready.agent.stderr();
    const said = reason === "" ? detail : reason;
    if (/api key|not signed in|login required|unauthor/i.test(said)) {
      this.#finish({
        kind: "failed",
        failure: "auth",
        credential: /invalid api key|unauthor/i.test(said)
          ? "rejected"
          : "missing",
        reason: said,
      });
      return;
    }
    this.#finish({
      kind: "failed",
      failure: this.ready.agent.exited ? "runtime_exited" : "unknown",
      reason: said === "" ? `${COMMAND} said nothing` : said,
    });
  }

  #finish(outcome: TurnOutcome): void {
    if (this.#ended) return;
    this.#ended = true;
    // The runtime has said the turn is over, so `status()` says idle from here on: a prompt an
    // observer of this event sends must not be told `busy`.
    this.#turn = false;
    this.#clearGrace();
    this.#emit(
      { type: "turn_ended", outcome },
      { kind: "turn_ended", outcome },
    );
  }

  /**
   * Token totals, counted from this session's opening as oar counts them. ACP already reports
   * them that way — its `usage` is the session's own counters, not this turn's — so each answer
   * replaces the totals rather than adding a turn's worth to them.
   */
  #noteUsage(answer: Record<string, unknown>): void {
    const usage = asObject(answer.usage);
    if (usage === undefined) return;
    const input = number(usage.inputTokens);
    const output = number(usage.outputTokens);
    if (input === undefined && output === undefined) return;
    this.#spent = {
      input: input ?? this.#spent.input,
      output: output ?? this.#spent.output,
      cacheRead: number(usage.cachedReadTokens) ?? this.#spent.cacheRead,
    };
    this.#emit(
      { type: "usage", usage },
      {
        kind: "usage",
        usage: {
          tokens: {
            input: this.#spent.input,
            output: this.#spent.output,
            ...(this.#spent.cacheRead === 0
              ? {}
              : { cacheRead: this.#spent.cacheRead }),
          },
        },
      },
    );
  }

  /** What the agent says as it works: one frame per `session/update`, events where read. */
  #event(method: string, params: Record<string, unknown>): void {
    if (method !== "session/update") return;
    const update = asObject(params.update);
    if (update === undefined) return;
    const kind = string(update.sessionUpdate) ?? "unknown";
    this.#emit({ type: `acp/${kind}`, update }, ...this.#read(kind, update));
  }

  #read(kind: string, update: Record<string, unknown>): RuntimeEventBody[] {
    if (kind === "agent_message_chunk") {
      const text = textOf(update.content);
      return text === undefined
        ? []
        : [
            {
              kind: "text_delta",
              text,
              ...(string(update.messageId) === undefined
                ? {}
                : { messageId: string(update.messageId) }),
            },
          ];
    }
    if (kind === "agent_thought_chunk") {
      const text = textOf(update.content);
      return text === undefined
        ? []
        : [
            {
              kind: "reasoning",
              content: { kind: "text", text },
              ...(string(update.messageId) === undefined
                ? {}
                : { messageId: string(update.messageId) }),
            },
          ];
    }
    if (kind === "tool_call") {
      const callId = string(update.toolCallId);
      if (callId === undefined) return [];
      const meta = asObject(update._meta);
      const input = update.rawInput;
      return [
        {
          kind: "tool_call_started",
          callId,
          tool:
            string(meta?.tool_name) ?? string(update.title) ?? "unknown_tool",
          ...(input === undefined ? {} : { input: JSON.stringify(input) }),
        },
      ];
    }
    if (kind === "tool_call_update") {
      const callId = string(update.toolCallId);
      if (callId === undefined) return [];
      const status = string(update.status);
      if (status !== "completed" && status !== "failed") {
        const preview = toolText(update);
        return preview === undefined
          ? []
          : [{ kind: "tool_call_progress", callId, output: preview }];
      }
      const content = toolParts(update);
      return [
        {
          kind: "tool_call_ended",
          callId,
          result: status === "completed" ? "ok" : "failed",
          ...(content.length === 0 ? {} : { content }),
        },
      ];
    }
    if (kind === "usage_update") {
      const used = number(update.used);
      const size = number(update.size);
      if (used === undefined || size === undefined) return [];
      if (
        this.#context !== undefined &&
        this.#context.tokens === used &&
        this.#context.window === size
      ) {
        return [];
      }
      this.#context = { tokens: used, window: size };
      return [
        {
          kind: "usage",
          usage: {
            context: {
              tokens: used,
              contextWindow: size,
              percent: size === 0 ? null : Math.round((used / size) * 100),
            },
          },
        },
      ];
    }
    return [];
  }

  /**
   * What the agent asks of the client. A permission request is answered yes (`allow_always` when
   * the agent offers it) for the reason every adapter answers yes: nobody sits at the prompt.
   */
  #call(method: string, params: Record<string, unknown>): unknown {
    if (method !== "session/request_permission") {
      throw new Error(`no client for ${method}`);
    }
    const options = array(params.options)
      .map((entry) => asObject(entry))
      .filter((entry): entry is Record<string, unknown> => entry !== undefined);
    const chosen =
      options.find((entry) => entry.optionId === "allow_always") ??
      options.find((entry) => entry.kind === "allow_always") ??
      options.find((entry) => entry.kind === "allow_once") ??
      options[0];
    const optionId = string(chosen?.optionId);
    if (optionId === undefined) {
      return { outcome: { outcome: "cancelled" } };
    }
    return { outcome: { outcome: "selected", optionId } };
  }

  /** The child ended: a turn under way is a turn that stopped without its own answer. */
  #exit(code: number | null): void {
    this.#clearGrace();
    if (this.#turn) {
      this.#finish(
        this.#aborted || this.#disposed
          ? { kind: "aborted" }
          : {
              kind: "failed",
              failure: "runtime_exited",
              reason:
                this.ready.agent.stderr() ||
                `${COMMAND} exited ${code ?? "without a code"}`,
            },
      );
    }
    this.#turn = false;
    this.kernel.processExited(code);
  }

  #clearGrace(): void {
    if (this.#grace === undefined) return;
    clearTimeout(this.#grace);
    this.#grace = undefined;
  }

  #emit(native: Record<string, unknown>, ...events: RuntimeEventBody[]): void {
    this.kernel.frame({ type: String(native.type ?? "acp"), native, events });
  }
}

/** ACP's `initialize`: the client half of what this host does is nothing — no fs, no terminal. */
function handshake(): Record<string, unknown> {
  return { protocolVersion: 1, clientCapabilities: {} };
}

/** The session's MCP servers in ACP's shape: oar's `http` is ACP's streamable HTTP. */
function mcpEntryOf(server: McpServer): Record<string, unknown> {
  if ("command" in server) {
    return {
      name: server.name,
      command: server.command,
      args: [...(server.args ?? [])],
      env: Object.entries(server.env ?? {}).map(([name, value]) => ({
        name,
        value,
      })),
    };
  }
  return {
    type: "http",
    name: server.name,
    url: server.url,
    headers: Object.entries(server.headers ?? {}).map(([name, value]) => ({
      name,
      value,
    })),
  };
}

interface Choice {
  readonly id: string;
  readonly current: string | undefined;
  readonly values: readonly string[];
  readonly labels: ReadonlyMap<string, string>;
}

interface Options {
  readonly options: readonly Choice[];
}

function optionsOf(answer: Record<string, unknown> | undefined): Options {
  const options: Choice[] = [];
  for (const raw of array(answer?.configOptions)) {
    const entry = asObject(raw);
    const id = string(entry?.id);
    if (entry === undefined || id === undefined) continue;
    const values: string[] = [];
    const labels = new Map<string, string>();
    for (const item of array(entry.options)) {
      const one = asObject(item);
      const value = string(one?.value);
      if (value === undefined) continue;
      values.push(value);
      labels.set(value, string(one?.name) ?? value);
    }
    options.push({
      id,
      current: string(entry.currentValue),
      values,
      labels,
    });
  }
  return { options };
}

function modelsOf(options: Options): ModelEntry[] {
  const model = options.options.find((entry) => entry.id === "model");
  if (model === undefined) return [];
  const thinking = options.options.find((entry) => entry.id === "thinking");
  return model.values.map((value) => ({
    id: value,
    displayName: model.labels.get(value) ?? value,
    ...(thinking === undefined || thinking.values.length === 0
      ? {}
      : { effortLevels: thinking.values, defaultEffort: thinking.current }),
    ...(model.current === value ? { default: true as const } : {}),
  }));
}

function textOf(content: unknown): string | undefined {
  const block = asObject(content);
  if (block === undefined) return undefined;
  const text = string(block.text);
  return text === undefined || text === "" ? undefined : text;
}

function toolText(update: Record<string, unknown>): string | undefined {
  const output = asObject(update.rawOutput);
  const stdout = string(output?.stdout);
  if (stdout !== undefined && stdout !== "") return stdout;
  return textOf(array(update.content).map((entry) => asObject(entry))[0]);
}

function toolParts(update: Record<string, unknown>): ToolOutputPart[] {
  const parts: ToolOutputPart[] = [];
  for (const raw of array(update.content)) {
    const text = textOf(asObject(raw)?.content);
    if (text !== undefined) parts.push({ type: "text", text });
  }
  if (parts.length > 0) return parts;
  const fallback = toolText(update);
  return fallback === undefined ? [] : [{ type: "text", text: fallback }];
}

/**
 * Why a resumed session could not be opened, in oar's vocabulary: missing, held by someone else,
 * or anything else as it came.
 */
function openFailure(error: unknown, resume: string | undefined): unknown {
  if (resume === undefined || !(error instanceof AcpError)) return error;
  if (/session not found/i.test(error.message)) {
    return new SessionNotFoundError(resume, error.message, {
      method: error.method,
      native: { code: error.code, data: asObject(error.data) ?? null },
    });
  }
  if (/already open|in use/i.test(error.message)) {
    return new SessionUnavailableError(resume, error.message, {
      reason: "in_use",
      method: error.method,
      native: { code: error.code, data: asObject(error.data) ?? null },
    });
  }
  return error;
}

function refuse(options: SessionOptions): void {
  for (const key of Object.keys(REFUSED) as RefusedKey[]) {
    const value = options[key];
    // `goals: false` and `endTurnProcessesOnAbort: false` are documented as "omission or false
    // preserves native behavior", so they are the default, not a refusal.
    if (value === undefined || value === false) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    throw new UnsupportedOptionError(key, REFUSED[key]);
  }
}

function checkedResume(resume: string): string {
  if (resume === "" || resume.startsWith("-") || resume.includes("\0")) {
    throw new UnsupportedOptionError(
      "resume",
      "resume must be a Mistral Vibe session id",
    );
  }
  return resume;
}

/** `session/close` where the agent still answers, then the process goes. */
async function close(
  agent: AcpAgent,
  sessionId: string | undefined,
): Promise<void> {
  if (sessionId !== undefined && !agent.exited) {
    await agent
      .request("session/close", { sessionId }, CLOSE_MS)
      .catch(() => undefined);
  }
  await agent.close();
}

function findCommand(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const path = env.PATH ?? "";
  // A `.cmd` shim would need a shell to run; the ACP entry point ships as an executable.
  const names = process.platform === "win32" ? [`${name}.exe`, name] : [name];
  for (const dir of path.split(delimiter)) {
    if (dir === "") continue;
    for (const candidate of names) {
      const full = join(dir, candidate);
      if (existsSync(full)) return full;
    }
  }
  return undefined;
}

function readVersion(command: string): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, ["--version"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${COMMAND} --version timed out`));
    }, VERSION_MS);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (out.length < 4096) out += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (err.length < 4096) err += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(
          new Error(
            err.trim() || out.trim() || `${COMMAND} --version exited ${code}`,
          ),
        );
        return;
      }
      const version = /\d+\.\d+(?:\.\d+)?/.exec(out);
      resolve(version?.[0] ?? out.trim().split(/\r?\n/)[0]?.trim());
    });
  });
}

function childEnv(
  base: NodeJS.ProcessEnv,
  overlay: SessionOptions["env"],
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  for (const [name, value] of Object.entries(overlay ?? {})) {
    if (value === null) delete env[name];
    else env[name] = value;
  }
  return env;
}

function executable(found: AvailableInstallation): string {
  if (found.via !== "executable") {
    throw new Error("Mistral Vibe runs the vibe-acp executable");
  }
  return found.command;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
