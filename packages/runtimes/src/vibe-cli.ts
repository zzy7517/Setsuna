/*
 * Mistral Vibe as one oar runtime. Prefer `vibe-app-server` when it is on PATH: that is the native
 * program surface (`session/start`, `turn/start`, `turn/steer`, `turn/interrupt`), and the only
 * path that can mid-turn steer. Fall back to `vibe-acp` over ACP when only that is installed —
 * `session/new` / `session/prompt` / `session/cancel` — which can queue but cannot steer
 * (`session/prompt` maps to `turn/start` and refuses a concurrent turn; ACP `session/steer` is
 * unimplemented on vibe-acp).
 *
 * One child process per session, outliving its turns. What the agent asks of the client mid-turn
 * (a permission / approval) is answered yes: oar's rule is that a session runs YOLO unless the
 * host asked otherwise (docs/spec, `contracts/session-options.d.ts`).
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
import { basename, delimiter, join } from "node:path";
import {
  AcpAgent,
  AcpError,
  array,
  asObject,
  number,
  string,
} from "./acp/client";

/** Native app-server: `turn/steer` works here. Preferred when present. */
const APP_SERVER = "vibe-app-server";
/** ACP bridge: queue and prompt only; no mid-turn steer. */
const ACP = "vibe-acp";
/** The plain CLI, looked for only to word the sentence a missing host entry point gets. */
const PLAIN = "vibe";
const VERSION_MS = 10_000;
const INIT_MS = 20_000;
const OPEN_MS = 60_000;
const MODELS_MS = 45_000;
const CLOSE_MS = 5_000;
/** How long a cancelled turn may take to end before the process is made to stop. */
const ABORT_GRACE_MS = 5_000;

type Backend = "app_server" | "acp";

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
    sessionCapabilities: (found) => ({
      images: false,
      // oar's `http` is ACP's streamable HTTP; Vibe answers with tools either way.
      mcpTransports: ["stdio", "http"],
      // App-server `session/statsUpdated` / ACP `usage_update` carry fullness and window.
      contextUsage: { tokens: true, contextWindow: true },
      // Mid-turn steer only on vibe-app-server (`turn/steer`); vibe-acp cannot.
      ...(backendOf(found) === "app_server" ? { steer: true as const } : {}),
    }),
    installation,
    listModels,
    session: openSession,
  },
  { execution: "process" },
);

function installation(): Promise<InstallationSnapshot> {
  // Prefer the native app-server so a host can steer; ACP is the older fallback.
  const appServer = findCommand(process.env, APP_SERVER);
  if (appServer !== undefined) {
    return readAppServerVersion(appServer).then((version) => ({
      kind: "available",
      via: "executable",
      command: appServer,
      ...(version === undefined ? {} : { version }),
    }));
  }
  const command = findCommand(process.env, ACP);
  if (command === undefined) {
    const plain = findCommand(process.env, PLAIN);
    return Promise.resolve(
      plain === undefined
        ? { kind: "not_found" }
        : {
            kind: "unsupported",
            code: "dependency_missing",
            reason: `Mistral Vibe is installed at ${plain}, but this build has no ${APP_SERVER} or ${ACP}: a host drives one of those`,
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

function backendOf(found: AvailableInstallation): Backend {
  if (found.via !== "executable") return "acp";
  const name = basename(found.command);
  return name === APP_SERVER || name.startsWith(`${APP_SERVER}.`)
    ? "app_server"
    : "acp";
}

/**
 * The models a session would be offered. App-server answers `config/read` with the catalog;
 * ACP has no list of its own, so `session/new` answers with the model and thinking menus it
 * would start with. Nothing is persisted and no model is called.
 */
async function listModels(
  found: AvailableInstallation,
  options?: ListModelsOptions,
): Promise<ListModelsResult> {
  return backendOf(found) === "app_server"
    ? listModelsAppServer(found, options)
    : listModelsAcp(found, options);
}

async function listModelsAcp(
  found: AvailableInstallation,
  options?: ListModelsOptions,
): Promise<ListModelsResult> {
  const command = executable(found);
  const cwd = options?.cwd ?? tmpdir();
  const agent = AcpAgent.start({ command, cwd, env: process.env });
  try {
    await agent.request("initialize", handshakeAcp(), INIT_MS);
    const answer = asObject(
      await agent.request("session/new", { cwd, mcpServers: [] }, MODELS_MS),
    );
    const opened = optionsOf(answer);
    const models = modelsOf(opened);
    await closeAcp(agent, string(answer?.sessionId));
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

async function listModelsAppServer(
  found: AvailableInstallation,
  options?: ListModelsOptions,
): Promise<ListModelsResult> {
  const command = executable(found);
  const cwd = options?.cwd ?? tmpdir();
  const agent = AcpAgent.start({ command, cwd, env: process.env });
  try {
    await handshakeAppServer(agent);
    const answer = asObject(
      await agent.request(
        "config/read",
        { cwd, refreshModelCatalog: true },
        MODELS_MS,
      ),
    );
    const models = modelsOfAppServer(answer);
    await agent.close();
    return { kind: "ok", models };
  } catch (error) {
    await agent.close();
    const detail = messageOf(error);
    if (
      /api key|not signed in|login required|unauthorized|mistral_api_key/i.test(
        detail,
      )
    ) {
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
  return backendOf(found) === "app_server"
    ? openAppServerSession(found, options, context, cwd)
    : openAcpSession(found, options, context, cwd);
}

async function openAcpSession(
  found: AvailableInstallation,
  options: SessionOptions,
  context: SessionOpenContext | undefined,
  cwd: string,
): Promise<Session> {
  const command = executable(found);
  const agent = AcpAgent.start({
    command,
    cwd,
    env: childEnv(process.env, options.env),
  });
  try {
    await agent.request("initialize", handshakeAcp(), INIT_MS);
    const servers = (options.mcpServers ?? []).map(mcpEntryOfAcp);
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
      throw new Error(`${ACP} opened no session`);
    }
    await applyOptionsAcp(agent, id, options, optionsOf(answer));
    return startAcpSession({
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

async function openAppServerSession(
  found: AvailableInstallation,
  options: SessionOptions,
  context: SessionOpenContext | undefined,
  cwd: string,
): Promise<Session> {
  const command = executable(found);
  const agent = AcpAgent.start({
    command,
    cwd,
    env: childEnv(process.env, options.env),
  });
  try {
    await handshakeAppServer(agent);
    const resume =
      options.resume === undefined ? undefined : checkedResume(options.resume);
    const params = appServerOpenParams(cwd, options, resume);
    let answer: Record<string, unknown> | undefined;
    try {
      answer = asObject(
        await agent.request(
          resume === undefined ? "session/start" : "session/resume",
          params,
          OPEN_MS,
        ),
      );
    } catch (error) {
      throw openFailure(error, resume);
    }
    const state = asObject(answer?.state);
    const session = asObject(state?.session);
    const id = resume ?? string(session?.id);
    if (id === undefined) {
      throw new Error(`${APP_SERVER} opened no session`);
    }
    // session/start carries model and effort. session/resume cannot: Vibe forbids
    // those fields and rejects the open. Both paths then write them here, which is
    // also where a refused value becomes UnsupportedOptionError.
    if (options.model !== undefined && options.model !== "") {
      await setAppServerModel(agent, id, options);
    } else if (options.effort !== undefined) {
      await setAppServerModel(agent, id, options);
    }
    return startAppServerSession({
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

/** `initialize` then the required `initialized` notification. */
async function handshakeAppServer(agent: AcpAgent): Promise<void> {
  await agent.request("initialize", handshakeApp(), INIT_MS);
  agent.notify("initialized", {});
}

function appServerOpenParams(
  cwd: string,
  options: SessionOptions,
  resume: string | undefined,
): Record<string, unknown> {
  const agentConfig: Record<string, unknown> = {
    cwd,
    headless: true,
    trustWorkspace: true,
    // YOLO unless the host asked to leave the user's own approval policy alone.
    ...(options.nativePermissions === "inherit" ? {} : { autoApprove: true }),
    mcpServers: (options.mcpServers ?? []).map(mcpEntryOfAppServer),
  };
  // session/resume accepts agentConfig and sessionId only. model, reasoningEffort,
  // and sessionOnly belong to session/start; sending them on resume is an invalid
  // request and the session never opens. A resumed session gets them afterwards
  // from config/model/write, which is also session-only.
  if (resume !== undefined) {
    return { agentConfig, sessionId: resume };
  }
  return {
    agentConfig,
    // Do not rewrite the user's default model when the host picks one for this session.
    sessionOnly: true,
    ...(options.model !== undefined && options.model !== ""
      ? { model: options.model }
      : {}),
    ...(options.effort !== undefined
      ? { reasoningEffort: options.effort }
      : {}),
  };
}

async function setAppServerModel(
  agent: AcpAgent,
  sessionId: string,
  options: SessionOptions,
): Promise<void> {
  // Resume cannot carry model or effort, so this write is how a resumed session
  // gets them. Start already sent them; a value the server refuses surfaces here.
  if (options.model === undefined && options.effort === undefined) return;
  try {
    await agent.request(
      "config/model/write",
      {
        sessionId,
        ...(options.model !== undefined && options.model !== ""
          ? { modelAlias: options.model }
          : {}),
        ...(options.effort !== undefined
          ? { reasoningEffort: options.effort }
          : {}),
        sessionOnly: true,
      },
      CLOSE_MS,
    );
  } catch (error) {
    const detail = messageOf(error);
    if (
      /model|effort|thinking|unknown|not (found|offered|available)/i.test(
        detail,
      )
    ) {
      throw new UnsupportedOptionError(
        options.model !== undefined ? "model" : "effort",
        detail,
      );
    }
    throw error;
  }
}

/**
 * The choices a session offers, applied as the host asked for them. A value the agent does not
 * offer rejects the open: oar never opens a session that quietly runs on another model or
 * another thinking level than the one asked for.
 */
async function applyOptionsAcp(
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

function startAcpSession(ready: {
  id: string;
  command: string;
  cwd: string;
  agent: AcpAgent;
  context: SessionOpenContext | undefined;
  retainedBytes?: number;
}): Session {
  const kernel = createSessionKernel(ready.id, undefined, ready.retainedBytes);
  if (ready.context !== undefined) kernel.opened(ready.context);
  const live = new LiveAcp(kernel, ready);
  return sealSession(live.adapter());
}

function startAppServerSession(ready: {
  id: string;
  command: string;
  cwd: string;
  agent: AcpAgent;
  context: SessionOpenContext | undefined;
  retainedBytes?: number;
}): Session {
  const kernel = createSessionKernel(ready.id, undefined, ready.retainedBytes);
  if (ready.context !== undefined) kernel.opened(ready.context);
  const live = new LiveAppServer(kernel, ready);
  return sealSession(live.adapter());
}

/**
 * One open conversation over vibe-app-server: turns are `turn/start`, steers are
 * `turn/steer`, stops are `turn/interrupt`, and the turn ends on `turn/completed`.
 */
class LiveAppServer {
  #turn = false;
  #turnId: string | undefined;
  #ended = false;
  #aborted = false;
  #disposed = false;
  #generation = 0;
  #held: Held[] = [];
  #grace: NodeJS.Timeout | undefined;
  #spent = { input: 0, output: 0, cacheRead: 0 };
  #context: { tokens: number; window: number } | undefined;
  /** How much of an assistant / reasoning entry we have already emitted as deltas. */
  #streamed = new Map<string, number>();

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
          () => this.#begin(input, options?.images, options?.inputId),
        ),
      steer: (input, options) =>
        this.kernel.control(
          {
            kind: "steer",
            input,
            ...(options?.inputId === undefined
              ? {}
              : { inputId: options.inputId }),
            ...(options?.images === undefined
              ? {}
              : { images: options.images }),
          },
          () => this.#steer(input, options?.images, options?.inputId),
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
          this.#interrupt();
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
          await closeAppServer(this.ready.agent, this.ready.id);
        }),
    };
  }

  #begin(
    input: string,
    images?: readonly { path: string }[],
    inputId?: string,
  ): ResponseBody {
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
    this.#turnId = undefined;
    this.#streamed.clear();
    const generation = ++this.#generation;
    void this.ready.agent
      .request("turn/start", {
        sessionId: this.ready.id,
        message: [{ type: "text", text: input }],
        ...(inputId === undefined ? {} : { clientUserMessageId: inputId }),
      })
      .then(
        (answer) => this.#started(asObject(answer)),
        (error) => this.#failed(error, generation),
      );
    return { kind: "accepted" };
  }

  async #steer(
    input: string,
    images?: readonly { path: string }[],
    inputId?: string,
  ): Promise<ResponseBody> {
    if ((images?.length ?? 0) > 0) {
      return {
        kind: "rejected",
        code: "unsupported",
        reason: "Mistral Vibe takes no images from this host yet",
      };
    }
    if (!this.#turn || this.#turnId === undefined) {
      return {
        kind: "rejected",
        code: "no_active_turn",
        reason: "nothing is running",
      };
    }
    if (this.ready.agent.exited) {
      return {
        kind: "rejected",
        code: "error",
        reason: "the agent is gone",
      };
    }
    const turnId = this.#turnId;
    try {
      const reply = asObject(
        await this.ready.agent.request("turn/steer", {
          sessionId: this.ready.id,
          expectedTurnId: turnId,
          message: [{ type: "text", text: input }],
          ...(inputId === undefined ? {} : { clientUserMessageId: inputId }),
        }),
      );
      return {
        kind: "accepted",
        ...(reply === undefined ? {} : { native: reply }),
      };
    } catch (error) {
      const reason = messageOf(error);
      if (/no active turn|not_steerable|expected.?turn/i.test(reason)) {
        return {
          kind: "rejected",
          code: "no_active_turn",
          reason: reason === "" ? "nothing is running" : reason,
        };
      }
      return {
        kind: "rejected",
        code: "error",
        reason: reason === "" ? `${APP_SERVER} refused the steer` : reason,
      };
    }
  }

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
          const taken = this.#begin(next.input, undefined, next.inputId);
          if (taken.kind === "rejected") this.#held.unshift(next);
          return taken;
        },
      )
      .catch(() => undefined);
  }

  #started(answer: Record<string, unknown> | undefined): void {
    const turn = asObject(answer?.turn);
    const id = string(turn?.id);
    if (id !== undefined) this.#noteTurnId(id);
  }

  #noteTurnId(id: string): void {
    this.#turnId = id;
    // An abort that raced the turn id: interrupt now that we can name it.
    if (this.#aborted) this.#interrupt();
  }

  #interrupt(): void {
    if (this.#turnId === undefined) return;
    void this.ready.agent
      .request("turn/interrupt", {
        sessionId: this.ready.id,
        expectedTurnId: this.#turnId,
      })
      .catch(() => undefined);
  }

  #failed(error: unknown, generation: number): void {
    if (generation !== this.#generation) return;
    if (this.#ended) return;
    if (this.#aborted) {
      this.#finish({ kind: "aborted" });
      return;
    }
    const reason = messageOf(error);
    const detail = this.ready.agent.stderr();
    const said = reason === "" ? detail : reason;
    if (
      /api key|not signed in|login required|unauthor|mistral_api_key/i.test(
        said,
      )
    ) {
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
      reason: said === "" ? `${APP_SERVER} said nothing` : said,
    });
  }

  #finish(outcome: TurnOutcome): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#turn = false;
    this.#turnId = undefined;
    this.#clearGrace();
    this.#emit(
      { type: "turn_ended", outcome },
      { kind: "turn_ended", outcome },
    );
    if (!this.#disposed) this.#drain();
  }

  #event(method: string, params: Record<string, unknown>): void {
    if (method === "turn/started") {
      const turn = asObject(params.turn);
      const id = string(turn?.id);
      if (id !== undefined && this.#turn) this.#noteTurnId(id);
      this.#emit({ type: "app_server/turn_started", turn: params.turn });
      return;
    }
    if (method === "turn/completed") {
      this.#emit({ type: "app_server/turn_completed", turn: params.turn });
      const turn = asObject(params.turn);
      const id = string(turn?.id);
      // A late completion from a previous turn must not end the one under way.
      if (
        id !== undefined &&
        this.#turnId !== undefined &&
        id !== this.#turnId
      ) {
        return;
      }
      const status = string(turn?.status);
      if (this.#aborted || status === "interrupted") {
        this.#finish({ kind: "aborted" });
        return;
      }
      if (status === "completed") {
        this.#finish({ kind: "completed" });
        return;
      }
      if (status === "failed") {
        const err = asObject(turn?.error);
        const reason = string(err?.message) ?? "the turn failed";
        this.#finish({
          kind: "failed",
          failure: "unknown",
          reason,
        });
        return;
      }
      this.#finish({
        kind: "failed",
        failure: "unknown",
        reason: `Mistral Vibe stopped the turn: ${status ?? "unknown"}`,
      });
      return;
    }
    if (method === "history/entryAdded" || method === "history/entryUpdated") {
      this.#emit(
        { type: `app_server/${method.split("/").pop()}`, ...params },
        ...this.#history(method, params),
      );
      return;
    }
    if (method === "session/statsUpdated") {
      this.#emit(
        { type: "app_server/stats_updated", ...params },
        ...this.#stats(params),
      );
      return;
    }
    this.#emit({ type: `app_server/${method}`, ...params });
  }

  #history(
    method: string,
    params: Record<string, unknown>,
  ): RuntimeEventBody[] {
    if (method === "history/entryAdded") {
      const entry = asObject(params.entry);
      if (entry === undefined) return [];
      return this.#entryEvents(entry, true);
    }
    // entryUpdated: patches stream text; also re-read when the entry is replaced.
    const entryId = string(params.entryId);
    const patch = array(params.patch);
    if (entryId !== undefined && patch.length > 0) {
      return this.#patchEvents(entryId, patch);
    }
    const entry = asObject(params.entry);
    if (entry === undefined) return [];
    return this.#entryEvents(entry, false);
  }

  #entryEvents(
    entry: Record<string, unknown>,
    initial: boolean,
  ): RuntimeEventBody[] {
    const id = string(entry.id);
    const type = string(entry.type);
    if (type === "message" && string(entry.role) === "assistant") {
      const text = contentText(entry.content);
      if (text === undefined || id === undefined) return [];
      const prior = this.#streamed.get(id) ?? 0;
      if (text.length <= prior) return [];
      const delta = text.slice(prior);
      this.#streamed.set(id, text.length);
      return [
        {
          kind: "text_delta",
          text: delta,
          ...(id === undefined ? {} : { messageId: id }),
        },
      ];
    }
    if (type === "reasoning") {
      const text = string(entry.text);
      if (text === undefined || text === "" || id === undefined) return [];
      const prior = this.#streamed.get(id) ?? 0;
      if (text.length <= prior) return [];
      const delta = text.slice(prior);
      this.#streamed.set(id, text.length);
      return [
        {
          kind: "reasoning",
          content: { kind: "text", text: delta },
          messageId: id,
        },
      ];
    }
    if (type === "effect" && initial) {
      const callId = string(entry.toolCallId) ?? id;
      if (callId === undefined) return [];
      const detail = asObject(entry.detail);
      const tool =
        string(detail?.toolName) ??
        string(detail?.name) ??
        string(entry.title) ??
        "unknown_tool";
      const state = asObject(entry.state) ?? detail;
      const status = string(asObject(state)?.status) ?? string(entry.status);
      if (status === "completed" || status === "failed") {
        const output =
          string(asObject(state)?.output) ?? string(detail?.output);
        return [
          {
            kind: "tool_call_ended",
            callId,
            result: status === "completed" ? "ok" : "failed",
            ...(output === undefined
              ? {}
              : { content: [{ type: "text" as const, text: output }] }),
          },
        ];
      }
      return [
        {
          kind: "tool_call_started",
          callId,
          tool,
          ...(detail?.arguments === undefined && detail?.input === undefined
            ? {}
            : {
                input: JSON.stringify(
                  detail?.arguments ?? detail?.input ?? null,
                ),
              }),
        },
      ];
    }
    return [];
  }

  #patchEvents(entryId: string, patch: readonly unknown[]): RuntimeEventBody[] {
    const events: RuntimeEventBody[] = [];
    for (const raw of patch) {
      const op = asObject(raw);
      if (op === undefined) continue;
      const path = string(op.path) ?? "";
      const kind = string(op.op);
      // Streaming assistant text: append / replace on `/content/.../text` or `/text`.
      if (
        (kind === "append" || kind === "add" || kind === "replace") &&
        (path === "/text" ||
          path.endsWith("/text") ||
          /\/content\/\d+\/text$/.test(path))
      ) {
        const text = typeof op.value === "string" ? op.value : undefined;
        if (text === undefined || text === "") continue;
        if (kind === "replace") {
          const prior = this.#streamed.get(entryId) ?? 0;
          if (text.length <= prior) continue;
          const delta = text.slice(prior);
          this.#streamed.set(entryId, text.length);
          events.push({ kind: "text_delta", text: delta, messageId: entryId });
        } else {
          this.#streamed.set(
            entryId,
            (this.#streamed.get(entryId) ?? 0) + text.length,
          );
          events.push({ kind: "text_delta", text, messageId: entryId });
        }
      }
    }
    return events;
  }

  #stats(params: Record<string, unknown>): RuntimeEventBody[] {
    const stats = asObject(params.stats);
    const window = number(params.contextWindow);
    const used =
      number(asObject(stats?.tokenUsage)?.total) ??
      number(asObject(stats)?.tokens) ??
      number(params.used);
    if (used !== undefined && window !== undefined) {
      if (
        this.#context !== undefined &&
        this.#context.tokens === used &&
        this.#context.window === window
      ) {
        return [];
      }
      this.#context = { tokens: used, window };
      return [
        {
          kind: "usage",
          usage: {
            context: {
              tokens: used,
              contextWindow: window,
              percent: window === 0 ? null : Math.round((used / window) * 100),
            },
          },
        },
      ];
    }
    const input = number(asObject(stats?.tokenUsage)?.input);
    const output = number(asObject(stats?.tokenUsage)?.output);
    if (input === undefined && output === undefined) return [];
    this.#spent = {
      input: input ?? this.#spent.input,
      output: output ?? this.#spent.output,
      cacheRead:
        number(asObject(stats?.tokenUsage)?.cacheRead) ?? this.#spent.cacheRead,
    };
    return [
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
    ];
  }

  #call(method: string, params: Record<string, unknown>): unknown {
    // App-server approvals arrive as server requests; autoApprove usually
    // avoids them, but answer yes if one slips through.
    if (
      method === "callback/result" ||
      method.startsWith("callback/") ||
      method === "session/request_permission"
    ) {
      const callback = asObject(params.callback) ?? params;
      const callbackId =
        string(callback.callbackId) ?? string(params.callbackId);
      if (callbackId !== undefined) {
        return {
          callbackId,
          accepted: true,
          result: { decision: "approve" },
        };
      }
      const options = array(params.options)
        .map((entry) => asObject(entry))
        .filter(
          (entry): entry is Record<string, unknown> => entry !== undefined,
        );
      const chosen =
        options.find((entry) => entry.optionId === "allow_always") ??
        options.find((entry) => entry.kind === "allow_always") ??
        options[0];
      const optionId = string(chosen?.optionId);
      if (optionId !== undefined) {
        return { outcome: { outcome: "selected", optionId } };
      }
      return { accepted: true };
    }
    throw new Error(`no client for ${method}`);
  }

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
                `${APP_SERVER} exited ${code ?? "without a code"}`,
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
    this.kernel.frame({
      type: String(native.type ?? "app_server"),
      native,
      events,
    });
  }
}

/** One open ACP conversation: a child process, and the turns given to it. */
class LiveAcp {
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
      reason: said === "" ? `${ACP} said nothing` : said,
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
                `${ACP} exited ${code ?? "without a code"}`,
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

const handshakeAcp = handshake;

/**
 * App-server `initialize`: `clientInfo` + `capabilities` (vibe's `InitializeParams`).
 * Approvals may still arrive even when `autoApprove` is set on the session.
 */
function handshakeApp(): Record<string, unknown> {
  return {
    clientInfo: {
      name: "yuki",
      version: "0.1.0",
      title: "Yuki",
    },
    capabilities: {
      callbackKinds: ["approval"],
    },
  };
}

/** Flatten app-server content blocks (or a plain string) into one text string. */
function contentText(content: unknown): string | undefined {
  if (typeof content === "string") {
    return content === "" ? undefined : content;
  }
  const parts: string[] = [];
  for (const raw of array(content)) {
    if (typeof raw === "string") {
      if (raw !== "") parts.push(raw);
      continue;
    }
    const block = asObject(raw);
    if (block === undefined) continue;
    const kind = string(block.type);
    if (kind !== undefined && kind !== "text") continue;
    const text = string(block.text);
    if (text !== undefined && text !== "") parts.push(text);
  }
  if (parts.length === 0) return undefined;
  return parts.join("\n\n");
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

const mcpEntryOfAcp = mcpEntryOf;

/** App-server MCP entries: `transport` discriminator; env/headers as maps. */
function mcpEntryOfAppServer(server: McpServer): Record<string, unknown> {
  if ("command" in server) {
    return {
      transport: "stdio",
      name: server.name,
      command: server.command,
      args: [...(server.args ?? [])],
      env: { ...(server.env ?? {}) },
    };
  }
  return {
    // oar's `http` is streamable HTTP.
    transport: "streamable-http",
    name: server.name,
    url: server.url,
    headers: { ...(server.headers ?? {}) },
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

/** Models from app-server `config/read`: each `config.models[]` entry by alias. */
function modelsOfAppServer(
  answer: Record<string, unknown> | undefined,
): ModelEntry[] {
  const config = asObject(answer?.config);
  if (config === undefined) return [];
  const defaultAlias = string(config.defaultModelAlias);
  const activeAlias = string(asObject(config.activeModel)?.alias);
  const models: ModelEntry[] = [];
  for (const raw of array(config.models)) {
    const model = asObject(raw);
    const id = string(model?.alias);
    if (id === undefined) continue;
    const levels = array(model?.thinkingLevels)
      .map((value) => (typeof value === "string" ? value : undefined))
      .filter((value): value is string => value !== undefined);
    const thinking = string(model?.thinking);
    models.push({
      id,
      displayName: string(model?.displayName) ?? id,
      ...(levels.length === 0
        ? {}
        : {
            effortLevels: levels,
            ...(thinking === undefined ? {} : { defaultEffort: thinking }),
          }),
      ...(defaultAlias === id || activeAlias === id
        ? { default: true as const }
        : {}),
    });
  }
  return models;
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

const closeAcp = close;

/** App-server ends a session with `session/stop`, then the process goes. */
async function closeAppServer(
  agent: AcpAgent,
  sessionId: string | undefined,
): Promise<void> {
  if (sessionId !== undefined && !agent.exited) {
    await agent
      .request("session/stop", { sessionId }, CLOSE_MS)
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

/**
 * `vibe-app-server` has no `--version`; ask `initialize` for `serverInfo.version`.
 */
async function readAppServerVersion(
  command: string,
): Promise<string | undefined> {
  const agent = AcpAgent.start({
    command,
    cwd: tmpdir(),
    env: process.env,
  });
  try {
    const answer = asObject(
      await agent.request("initialize", handshakeApp(), INIT_MS),
    );
    return string(asObject(answer?.serverInfo)?.version);
  } catch {
    return undefined;
  } finally {
    await agent.close();
  }
}

function readVersion(
  command: string,
  label: string = ACP,
): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, ["--version"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${label} --version timed out`));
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
            err.trim() || out.trim() || `${label} --version exited ${code}`,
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
    throw new Error(`Mistral Vibe runs the ${APP_SERVER} or ${ACP} executable`);
  }
  return found.command;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
