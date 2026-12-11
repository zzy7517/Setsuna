/*
 * Sessions: an agent's side of a conversation, as its runtime holds it.
 *
 * A session is one runtime conversation (a Claude Code or Codex thread, reached through oar). The
 * host keeps what the runtime said in it (`session_entry`, in the clients' message shapes), and
 * what the runtime calls it (`native_id`), so the same conversation continues after a restart or
 * after an idle process was let go.
 *
 * - `Sessions` is the store and the door: which session holds a side of a conversation, opening
 *   one, and the sections a client reads (`core`, `transcript`, `usage`, `model`).
 * - `Live` is a runtime session that is open right now: one turn at a time, folded (`fold.ts`) into
 *   rows as it happens.
 *
 * Ported in its decisions from eta's oar delegate (`packages/eta-runtime-oar/src/delegate.ts`,
 * 0xfe-project/eta, MIT; see VENDORED.md): what a session opens with, the effort asked for a
 * thinking level, resuming, and letting an idle process go.
 *
 * A session belongs to a conversation or to a task. A conversation's is an agent's side of it,
 * found by (agent, conversation) and opened where the conversation's project is. A task's is where
 * the task's executor works (`session.task_id`, `conversation_id` NULL): the task runner names the
 * directory before each run (`forTask`), since a run may work in a worktree made for it, and the
 * session is opened with the host's tools for the task over MCP (`taskTools`), which the runner
 * serves. A conversation's session is never a task's, and nothing that looks one up by its
 * conversation finds a task's. (eta files a task's session under a key of its own,
 * `session-owner.ts`.) A conversation's session is opened with its own tools over MCP
 * (`conversationTools`, `tasks/conversation-tools.ts`): what a bot needs to propose and follow up
 * work, never an executor's tools, since it works on no task.
 *
 * An agent pinned to an SSH machine has its sessions there (`ssh/runtimes.ts`, the thin runtime):
 * the runtime session is the machine's daemon's, and what it says is streamed here and folded the
 * same way. Such a session is not this host's to end when the host stops: it is let go of
 * (`Live.detach`) and goes on there, and a host that starts again takes it up from where its
 * transcript stood (`rejoin`, by `remoteSeq`).
 */
import {
  installedSessionCapabilities,
  SessionNotFoundError,
  SessionUnavailableError,
  UnsupportedOptionError,
  type AvailableInstallation,
  type ControlOutcome,
  type McpServer,
  type Event,
  type InputImage,
  type RefusedSessionOptions,
  type Runtime,
  type Session,
  type SessionOptions,
  type TokenTotals,
  type TurnOutcome,
} from "@botiverse/oar";
import type {
  AgentMessage,
  AssistantMessage,
  ContextReading,
  GenerationRate,
  MemberSpend,
  ThinkingLevel,
  TranscriptSection,
  Usage,
  ViewCore,
  ViewMessageRow,
} from "@eta/client-contracts";
import type { AgentSnapshot } from "../agents";
import type { Wire } from "../pipe/wire-service";
import { effortFor, effortsFor, type Offering } from "@yuki/runtimes";
import { modelAskedFor } from "./model-id";
import { type RemoteRuntimes, type Taken, ThinRuntime } from "../ssh/runtimes";
import { messageOf, newId, type Row, type Store } from "../store";
import { publish } from "../wire";
import { PriceCatalog } from "../usage/pricing";
import { restored, SessionContext, type ContextSaved } from "./context";
import { emptyUsage, Fold, type RunEnd } from "./fold";

/** Rows of a transcript a client is sent; older ones are paged for with `sessions.history`. */
export const TRANSCRIPT_WINDOW = 200;

/** A picture is sent with a transcript up to this size; past it the view fetches it. */
const INLINE_IMAGE_CHARS = 200_000;

/** An idle runtime's process is let go after this long; the next turn resumes the conversation. */
const IDLE_MS = 10 * 60_000;

/** A stop the runtime does not confirm in this long ends the turn here, and the process with it. */
const ABORT_GRACE_MS = 15_000;

/** How long after its first output a generation in flight gets its first estimate. */
const FIRST_RATE_AFTER = 250;

/** The longest wait between two estimates of a generation in flight. */
const RATE_INTERVAL = 1_000;

/** What the runtime said about a message that makes it longer: text, a thought, a call's input. */
const OUTPUT: ReadonlySet<string> = new Set([
  "text_delta",
  "reasoning",
  "tool_call_started",
  "tool_call_input",
  "tool_call_input_delta",
]);

/** Rejections that mean there is no turn left to stop. */
const NOTHING_TO_STOP: ReadonlySet<string> = new Set([
  "no_active_turn",
  "runtime_exited",
  "disposed",
  "session_released",
]);

export interface SessionRecord {
  id: string;
  agentId: string;
  conversationId: string | null;
  /** The task this session works on, when it is a task's: then `conversationId` is null. */
  taskId: string | null;
  runtime: string;
  /** What the runtime calls it; null until it opens. */
  nativeId: string | null;
  cwd: string;
  /**
   * The id the next launch passes to the CLI. A display name the runtime
   * reported is not stored here.
   */
  model: string | null;
  /** The side moved to another runtime session; this one is only what was said. */
  retired: boolean;
  createdAt: number;
  updatedAt: number;
  lastSeq: number;
  /** How full the model's context was when the runtime last said; null until it did. */
  context: ContextSaved | null;
  /**
   * On an SSH machine's session: the machine's record its transcript stands at, so that a host
   * taking the session up again folds nothing twice. Null on this machine's.
   */
  remoteSeq: number | null;
}

const COLUMNS =
  "id, agent_id, conversation_id, task_id, runtime, native_id, cwd, model, retired, created_at, updated_at, last_seq, context_used, context_window, context_observed_at, context_model, context_compacted_at, context_reason, remote_seq";

/** The host's tools of one task session, served over MCP: what a runtime session is opened with, and how to stop serving them. */
export interface TaskToolServer {
  server: Extract<McpServer, { type: "http" }>;
  close(): Promise<void>;
}

/**
 * The runtime could not be opened or could not take the turn: not installed, not signed in, or it failed to start.
 *
 * One with a `cause` wraps what the runtime said after a colon ("… could not open the session: spawn … ENOENT"):
 * those words are for the host's log, not for a timeline. One without is a sentence of the host's own.
 */
export class Unavailable extends Error {
  readonly code = "unavailable" as const;
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "Unavailable";
  }
}

/** The runtime's process ended between turns: the session must be opened again. */
class Gone extends Error {
  constructor() {
    super("the runtime's process ended");
    this.name = "Gone";
  }
}

/** How a turn went, and everything the session gained while it was under way. */
export interface RunOutcome {
  end: RunEnd;
  rows: AgentMessage[];
}

interface Turn {
  /** The run's own id, for as long as it runs. */
  id: string;
  fold: Fold;
  rows: AgentMessage[];
  done: Promise<RunEnd>;
  settle: (end: RunEnd) => void;
}

/** A rough count of what a message holds, as eta estimates it: four characters a token. */
function estimateTokens(message: AssistantMessage): number {
  let chars = 0;
  for (const block of message.content) {
    if (block.type === "text") chars += block.text.length;
    else if (block.type === "thinking") chars += block.thinking.length;
    else if (block.type === "toolCall")
      chars += block.name.length + JSON.stringify(block.arguments).length;
  }
  return Math.ceil(chars / 4);
}

function recordOf(row: Row): SessionRecord {
  return {
    id: row.id as string,
    agentId: row.agent_id as string,
    conversationId: (row.conversation_id as string | null) ?? null,
    taskId: (row.task_id as string | null) ?? null,
    runtime: row.runtime as string,
    nativeId: (row.native_id as string | null) ?? null,
    cwd: row.cwd as string,
    model: (row.model as string | null) ?? null,
    retired: Number(row.retired) === 1,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    lastSeq: Number(row.last_seq),
    remoteSeq: (row.remote_seq as number | null | undefined) ?? null,
    context:
      row.context_observed_at === null || row.context_observed_at === undefined
        ? null
        : {
            model: String(row.context_model),
            used: (row.context_used as number | null) ?? null,
            window: (row.context_window as number | null) ?? null,
            observedAt: Number(row.context_observed_at),
            compactedAt: (row.context_compacted_at as number | null) ?? null,
            reason: (row.context_reason as ContextSaved["reason"]) ?? null,
          },
  };
}

/** What the row keeps of a reading, as parameters. */
function contextOf(saved: ContextSaved | null): (string | number | null)[] {
  return saved === null
    ? [null, null, null, null, null, null]
    : [
        saved.used,
        saved.window,
        saved.observedAt,
        saved.model,
        saved.compactedAt,
        saved.reason,
      ];
}

function endOf(outcome: TurnOutcome): RunEnd {
  if (outcome.kind === "completed") return { status: "completed" };
  if (outcome.kind === "aborted") return { status: "aborted" };
  return {
    status: "failed",
    error: `${outcome.failure}: ${outcome.reason}`,
    failure: outcome.failure,
    // Only a sign-in failure says which one it is.
    ...(outcome.failure === "auth" && outcome.credential !== undefined
      ? { credential: outcome.credential }
      : {}),
  };
}

/** Whether a failed resume means the runtime no longer has the conversation to continue. */
function isUnlistedResume(error: unknown): boolean {
  // Kept but held by another process is another matter, and not this one.
  return (
    error instanceof SessionNotFoundError ||
    (error instanceof SessionUnavailableError && error.reason === "archived")
  );
}

function exitText(event: Extract<Event, { kind: "exited" }>): string {
  const code = event.code === null ? "no exit code" : `code ${event.code}`;
  return event.reason === undefined
    ? `the runtime exited (${code})`
    : `the runtime exited (${code}): ${event.reason}`;
}

/**
 * Whether a turn of the session's own ended in what its stream says after `seq`: one that went
 * on while nobody read it, and is over now. A subagent's steps say nothing of the turn itself.
 * Synchronous, and nothing is left subscribed.
 */
function turnEndedIn(session: Session, seq: number | null): boolean {
  let ended = false;
  const off = session.events(
    (event) => {
      if (event.agentPath.length > 0) return;
      if (event.kind === "turn_ended") ended = true;
    },
    // What the machine keeps after that record: replayed at the subscribing, and synchronous.
    { cursor: { sessionId: session.id, afterSeq: seq ?? -1 } },
  );
  off();
  return ended;
}

/**
 * Where a picture is too big to ride along: its bytes are said, not sent (`sessions.image` has it).
 */
function withoutPictures<T extends { type: string }>(parts: readonly T[]): T[] {
  return parts.map((part) => {
    if (part.type !== "image") return part;
    const picture = part as T & { data: string; bytes?: number };
    return picture.data.length <= INLINE_IMAGE_CHARS
      ? part
      : ({
          ...picture,
          data: "",
          bytes: Math.floor((picture.data.length * 3) / 4),
        } as T);
  });
}

/** A message as a client is sent it. */
function viewOf(message: AgentMessage): AgentMessage {
  if (message.role === "toolResult")
    return { ...message, content: withoutPictures(message.content) };
  if (message.role === "user" && Array.isArray(message.content))
    return { ...message, content: withoutPictures(message.content) };
  return message;
}

function viewRow(row: Row): ViewMessageRow {
  const message = JSON.parse(row.message as string) as AgentMessage;
  return {
    entryId: row.entry_id as string,
    seq: Number(row.seq),
    at: message.timestamp,
    message: viewOf(message),
  };
}

/** The model's own name out of an agent's `runtime:modelId`. */
function modelIdOf(model: string | null): string | null {
  if (model === null) return null;
  const cut = model.indexOf(":");
  return cut <= 0 ? model : model.slice(cut + 1);
}

/**
 * The id the next launch passes. A display name the runtime reported is not
 * one (`model-id.ts`); the agent's id is used instead, as Multica keeps the
 * configured id on `--model` and the label off it.
 */
function modelForLaunch(
  stored: string | null,
  agentModel: string | null,
): string | null {
  return modelAskedFor(stored) ?? modelAskedFor(modelIdOf(agentModel));
}

/** The session as the runtime's own session list shows it, so a person can tell whose it is. */
function sessionName(name: string): string {
  const clean = name.replaceAll("\0", "").trim();
  return clean === "" ? "Yuki" : clean.slice(0, 80);
}

/** What this runtime, at this version, refuses at open: what every version refuses and what this one adds. */
function refusalsOf(
  runtime: Runtime,
  installation: AvailableInstallation,
): RefusedSessionOptions {
  const declared = runtime.sessionCapabilities;
  // The helper reads only these members; its parameter asks for a `sessionCapabilities` that a
  // runtime built without `defineRuntime` may lack.
  return declared === undefined
    ? (runtime.refusedSessionOptions ?? {})
    : (installedSessionCapabilities(runtime as never, installation)
        .refusedSessionOptions ?? {});
}

/**
 * Whether this runtime takes images with a prompt. False when it says nothing of them, or the
 * declaration cannot be read without an installation in hand: a turn is never failed for an image
 * it would refuse (`capabilities.images` false rejects the prompt).
 */
function declaredImages(
  runtime: Runtime,
  installation?: AvailableInstallation,
): boolean {
  try {
    return (
      runtime.sessionCapabilities?.(
        installation ?? ({} as AvailableInstallation),
      )?.images === true
    );
  } catch {
    return false;
  }
}

/**
 * The tools a session is not given: a task's executor asks the user its own way (`ask_user`,
 * `tasks/questions.ts`), and Claude Code's own question tool would end a turn with nothing to
 * answer it — refused before it is called, as eta refused it. A runtime that declares it refuses
 * `disallowedTools` is given none of this: what it does with its own question tool is its own.
 */
export function disallowedToolsFor(
  runtime: string,
  refused: RefusedSessionOptions,
): readonly string[] | undefined {
  if (runtime !== "claude") return undefined;
  if (refused.disallowedTools !== undefined) return undefined;
  return ["AskUserQuestion"];
}

/**
 * What an open still sends: the effort level, and the agent's instructions. A runtime can refuse
 * one of them only by answering so (`UnsupportedOptionError`, naming it), and the open is tried
 * again with that one left out (`#startSession`).
 */
interface Kept {
  effort: boolean;
  appendSystemPrompt: boolean;
}

/**
 * A runtime session that is open: one turn at a time. What the runtime says is folded into rows
 * as it arrives and handed to `onCommit`; the turn's end is what `prompt` waits for.
 */
export class Live {
  readonly record: SessionRecord;
  readonly session: Session;
  /** The conversation was continued, not begun. */
  readonly resumed: boolean;
  /** The agent's instructions were given to the runtime as a system prompt when it opened. */
  readonly instructed: boolean;
  readonly #warn: (message: string) => void;
  readonly #onCommit: (
    live: Live,
    rows: AgentMessage[],
    fold: Fold,
    remoteSeq: number | null,
  ) => void;
  readonly #onChange: (live: Live) => void;
  readonly #onIdle: (live: Live) => void;
  readonly #off: () => void;
  readonly #offFrames: (() => void) | undefined;
  /** The host's tools the session was opened with; they stop being served with it. */
  readonly #tools: TaskToolServer | undefined;
  /**
   * The machine's record the transcript stood at when this was taken up, on a session of an SSH
   * machine that a host starting again found there: what it said up to it is folded already, and
   * is not again. Null for a session opened here and now.
   */
  readonly #skipBefore: number | null;
  /** The machine's record said last, on a session of an SSH machine. */
  #remoteSeq: number | null;
  /**
   * The machine's record before the first that went into the message being written: while one is,
   * the transcript stands there, since what went into the message is in no row until it closes.
   */
  #beforeOpen: number | null;
  /** Let go of without being ended: the host is stopping, and the session goes on where it is. */
  #detached = false;
  /** The turn taken up with the session (a host that started again): its end; null where none was under way. */
  #rejoined: Promise<RunOutcome> | null = null;
  /** The session is an SSH machine's (`ssh/runtimes.ts`): the host does not end it when it stops. */
  readonly remote: boolean;
  readonly #offClosed: (() => void) | undefined;
  #turn: Turn | undefined;
  /** The turn whose stop was asked (`abort`): it is stopped, not failed, however the machine ends it. */
  #stopping: Turn | undefined;
  /** The running token total the last message was charged up to; a reopened runtime counts anew. */
  #charged: TokenTotals | undefined;
  #model: string | null;
  #gone = false;
  #idle: ReturnType<typeof setTimeout> | undefined;
  /** How full the model's context is, as the runtime last said. */
  readonly #context: SessionContext;
  /** How fast the model writes: an estimate while a message is being written, else what the last one measured. */
  #rate: GenerationRate | null = null;
  #firstOutputAt: number | undefined;
  #lastOutputAt = 0;
  #nextEstimateAt = 0;
  /** The message being written that the rate is measured on. */
  #measuring: AssistantMessage | undefined;
  /**
   * The runtime takes images with a prompt. False, they are left out of it: handing them over is
   * what makes the prompt be refused, and the turn would fail for a picture.
   */
  readonly #images: boolean;

  constructor(options: {
    record: SessionRecord;
    session: Session;
    resumed: boolean;
    instructed: boolean;
    warn: (message: string) => void;
    onCommit: (
      live: Live,
      rows: AgentMessage[],
      fold: Fold,
      remoteSeq: number | null,
    ) => void;
    onChange: (live: Live) => void;
    onIdle: (live: Live) => void;
    onContext: (live: Live, saved: ContextSaved) => void;
    tools?: TaskToolServer | undefined;
    /** The machine's record the transcript stood at, for a session of an SSH machine taken up again. */
    skipBefore?: number | undefined;
    /** The session is on an SSH machine; `closed` is told when the machine says it is over there. */
    remote?: boolean | undefined;
    /** Told of every session of the machine that is over there, by the machine's id of it and the reason (`ssh/runtimes.ts`, `onClosed`). */
    closed?:
      | ((handler: (sessionId: string, reason: string) => void) => () => void)
      | undefined;
    /** A turn is under way on the machine there: it is this host's from the first record replayed. */
    underWay?: boolean | undefined;
    /** The runtime takes images (`capabilities.images`). Anything else is not handed one. */
    images?: boolean | undefined;
  }) {
    this.record = options.record;
    this.#tools = options.tools;
    this.session = options.session;
    this.resumed = options.resumed;
    this.instructed = options.instructed;
    this.#skipBefore = options.skipBefore ?? null;
    this.#remoteSeq = options.skipBefore ?? null;
    this.#beforeOpen = options.skipBefore ?? null;
    this.remote = options.remote === true;
    this.#images = options.images === true;
    // The machine tells of every session of its that is over, by the machine's id of it: of this
    // one's alone is something made. (Told of any one's, as this was, every session of the machine
    // took the first to end for its own end, and ended its turn as failed.)
    this.#offClosed = options.closed?.((sessionId, reason) => {
      if (sessionId === options.session.id) this.closed(reason);
    });
    this.#warn = options.warn;
    this.#onCommit = options.onCommit;
    this.#onChange = options.onChange;
    this.#onIdle = options.onIdle;
    const record = options.record;
    this.#model = record.model;
    this.#context = new SessionContext({
      session: record.id,
      runtime: record.runtime,
      model: () => `${record.runtime}:${this.#model ?? "default"}`,
      saved: record.context,
      save: (saved) => options.onContext(this, saved),
    });
    // A session taken up again replays what the machine said since the transcript stood: the
    // turn under way there is this host's before the first of it arrives, or it would be read by
    // nobody (the replay is at the subscribing, and synchronous).
    const cursor =
      this.#skipBefore === null
        ? undefined
        : { sessionId: options.session.id, afterSeq: this.#skipBefore };
    if (cursor !== undefined && options.underWay === true)
      this.#rejoined = this.#outcome(this.#begin());
    // Claude Code's reading is in its turn's result frame: its frames are read, and before the
    // events oar read out of them (observers hear a record in the order they came).
    this.#offFrames =
      record.runtime === "claude"
        ? options.session.rawEvents((record) => {
            // As below: a reader must not be taken down by what it told.
            try {
              if (this.#skipBefore !== null && record.seq <= this.#skipBefore)
                return;
              this.#context.frame(record);
            } catch (error) {
              options.warn(
                `[sessions] reading a frame failed: ${messageOf(error)}`,
              );
            }
          }, cursor)
        : undefined;
    this.#off = options.session.events(
      (event) => {
        // An observer that throws is inside the runtime's reader: it must not take it down.
        try {
          this.#see(event);
        } catch (error) {
          options.warn(
            `[sessions] folding an event failed: ${messageOf(error)}`,
          );
        }
      },
      cursor === undefined ? undefined : { cursor },
    );
    this.#armIdle();
  }

  /** A turn is under way. */
  get running(): boolean {
    return this.#turn !== undefined;
  }

  /** The runtime's process ended: nothing runs in this session again until it is opened anew. */
  get gone(): boolean {
    return this.#gone;
  }

  /** Let go of as the host stopped, with its turn going on where it is (an SSH machine's session). */
  get detached(): boolean {
    return this.#detached;
  }

  /** The machine's record said last, on a session of an SSH machine; null on this machine's. Where the transcript stands is what the store was told (`remote_seq`). */
  get remoteSeq(): number | null {
    return this.#remoteSeq;
  }

  /** Whether a turn is under way. */
  get underWay(): boolean {
    return this.#turn !== undefined;
  }

  /** The model in effect: what the runtime last said, else what it was asked for. */
  get model(): string | null {
    return this.#model;
  }

  /** The assistant message being written, while one is. */
  streaming(): AgentMessage | undefined {
    return this.#turn?.fold.streaming();
  }

  /** How full the model's context is (`context.ts`). */
  context(): ContextReading {
    return this.#context.reading();
  }

  /** How fast the model writes, while a turn is under way and after its first output; null otherwise. */
  rate(): GenerationRate | null {
    return this.#rate;
  }

  /** The section a client reads first: whether something is happening, and what it says so far. */
  core(): ViewCore {
    const streaming = this.streaming();
    return {
      session: this.record.id,
      cwd: this.record.cwd,
      running: this.running,
      ...(streaming === undefined ? {} : { streaming: viewOf(streaming) }),
    };
  }

  /**
   * Start a turn with these words, and wait for it to end. The words are the transcript's first
   * user row of the turn: the briefing it began with. `onStart` is told where the turn starts in
   * the transcript, once the runtime has taken the words.
   */
  async prompt(
    text: string,
    onStart?: (start: { runFrom: number; sessionId: string }) => void,
    images: readonly InputImage[] = [],
  ): Promise<RunOutcome> {
    const runFrom = this.record.lastSeq;
    if (this.#gone) throw new Gone();
    if (this.#turn !== undefined)
      throw new Unavailable("the session already has a turn under way");
    this.#disarmIdle();
    const fold = new Fold(
      this.record.runtime,
      this.#model ?? "",
      this.#charged,
    );
    let settle!: (end: RunEnd) => void;
    const done = new Promise<RunEnd>((resolve) => (settle = resolve));
    const turn: Turn = { id: newId(), fold, rows: [], done, settle };
    this.#turn = turn;
    // The briefing waits in the fold: it is written only once the runtime has taken it.
    fold.user(text);
    this.#onChange(this);
    let taken: ControlOutcome;
    try {
      // A runtime that takes no images refuses a prompt that carries them, and the turn would
      // fail. The text already says of each one why it was not shown (`Attachments.tell`).
      const shown = this.#images ? images : [];
      taken = await this.session.prompt(
        text,
        shown.length === 0 ? undefined : { images: shown },
      );
    } catch (error) {
      fold.take();
      this.#finish(turn, {
        status: "failed",
        error: `the runtime could not be reached: ${messageOf(error)}`,
      });
      return await this.#outcome(turn);
    }
    if (taken.kind === "rejected") {
      fold.take();
      this.#finish(turn, {
        status: "failed",
        error: `the runtime did not take the prompt (${taken.code}): ${taken.reason}`,
      });
    } else {
      this.#context.start(turn.id);
      this.#commit(turn);
      onStart?.({ runFrom, sessionId: this.record.id });
    }
    return await this.#outcome(turn);
  }

  /**
   * Words into the turn under way. False when there is none or the runtime would not take them:
   * the caller still owns the words.
   */
  async steer(text: string): Promise<boolean> {
    const turn = this.#turn;
    if (this.#gone || turn === undefined || this.session.steer === undefined)
      return false;
    let taken: ControlOutcome;
    try {
      taken = await this.session.steer(text);
    } catch {
      return false;
    }
    if (taken.kind === "rejected") return false;
    turn.fold.user(text);
    this.#commit(turn);
    this.#onChange(this);
    return true;
  }

  /** Stop the turn under way; it ends `aborted`. A session with no turn is left alone. */
  async abort(): Promise<void> {
    const turn = this.#turn;
    if (turn === undefined) return;
    // Asked already: once is enough, and the second ask would be refused as nothing to stop.
    if (this.#stopping === turn) return;
    this.#stopping = turn;
    let code: string | undefined;
    try {
      const outcome = await this.session.abort();
      if (outcome.kind === "rejected") code = outcome.code;
    } catch (error) {
      code = error instanceof Error ? error.name : "error";
    }
    // The runtime says there is nothing to stop, or nowhere to stop it: the turn is over, here.
    if (code !== undefined && NOTHING_TO_STOP.has(code)) {
      this.#finish(turn, { status: "aborted" });
      return;
    }
    if (code !== undefined)
      this.#warn(
        `[sessions] the runtime did not confirm the stop (${code}); waiting for the turn to end`,
      );
    // A stop nobody confirms must not hold the reply (and its lane) forever.
    setTimeout(() => {
      if (this.#turn === turn) this.#finish(turn, { status: "aborted" });
    }, ABORT_GRACE_MS).unref();
  }

  /**
   * The machine says the session is over there (ended from its page, its process went, or what it
   * kept of it was lost): the turn under way ends with it, and nothing runs in this session again
   * until it is opened anew. One the user asked to stop is stopped (`#finish`); one nobody
   * stopped, with the session gone under it, failed.
   */
  closed(reason: string): void {
    this.#gone = true;
    if (this.#turn !== undefined)
      this.#finish(this.#turn, {
        status: "failed",
        error: `the session was ended on the machine (${reason})`,
      });
  }

  /**
   * Let go of the session as the host stops, on an SSH machine: nothing is asked of the machine,
   * the turn goes on there, and what it says is taken up by the host that starts after. The turn
   * is ended here as aborted, so that whoever waits for it is not held; the run that worked in
   * it knows better than to take that for its end (`#detached`).
   */
  detach(): void {
    const turn = this.#turn;
    this.#detached = true;
    this.#disarmIdle();
    this.#offFrames?.();
    this.#off();
    this.#offClosed?.();
    if (turn !== undefined && this.#turn === turn) {
      turn.fold.end({ status: "aborted" });
      turn.settle({ status: "aborted" });
    }
    this.#turn = undefined;
    void this.#tools?.close().catch(() => undefined);
  }

  /**
   * The turn taken up with the session (a host that started again found it under way on the
   * machine): its end. Null where none was under way, and nothing of it is this host's.
   */
  get rejoined(): Promise<RunOutcome> | null {
    return this.#rejoined;
  }

  /** A turn of this host's, for one that is under way on the machine already: what it says from here is folded into it. */
  #begin(): Turn {
    let settle!: (end: RunEnd) => void;
    const done = new Promise<RunEnd>((resolve) => (settle = resolve));
    const turn: Turn = {
      id: newId(),
      fold: new Fold(this.record.runtime, this.#model ?? "", this.#charged),
      rows: [],
      done,
      settle,
    };
    this.#turn = turn;
    this.#disarmIdle();
    this.#context.start(turn.id);
    return turn;
  }

  /** Let the runtime's process go, after the turn under way (if any) is stopped, and its tools stop being served. */
  async release(): Promise<void> {
    const turn = this.#turn;
    if (turn !== undefined) {
      await this.abort();
      await turn.done;
    }
    this.#disarmIdle();
    this.#offFrames?.();
    this.#off();
    this.#offClosed?.();
    await this.session.dispose().catch(() => undefined);
    await this.#tools?.close().catch(() => undefined);
  }

  #see(event: Event): void {
    // What the transcript stands at already (a session taken up again): folded once, not twice.
    if (this.#skipBefore !== null && event.seq <= this.#skipBefore) return;
    const before = this.#remoteSeq;
    this.#remoteSeq = event.seq;
    // Only the root agent is the transcript; a subagent's steps ride on the call they work in.
    if (event.agentPath.length > 0) {
      this.#turn?.fold.see(event);
      return;
    }
    if (event.kind === "model") {
      if (event.model !== "" && this.#model !== event.model) {
        this.#model = event.model;
        this.#context.remodel(event.receivedAt);
      }
      // The messages the runtime writes from now on are this model's.
      this.#turn?.fold.see(event);
      return;
    }
    if (event.kind === "exited") {
      // The process is gone; whatever it was doing ended with it.
      this.#gone = true;
      if (this.#turn !== undefined)
        this.#finish(this.#turn, { status: "failed", error: exitText(event) });
      return;
    }
    const turn = this.#turn;
    if (turn === undefined) return;
    const openBefore = turn.fold.open;
    // What the runtime says about the conversation itself (a report, a compaction) is not a row:
    // it is the context reading.
    if (event.kind === "usage")
      this.#context.sample(event.usage.context, event.receivedAt, event.seq);
    else if (event.kind === "compaction_started")
      this.#context.compacted(event.receivedAt, false);
    else if (event.kind === "compaction_ended")
      this.#context.compacted(event.receivedAt, event.outcome === "completed");
    if (event.kind === "turn_ended") {
      // The reading first: the turn's own result is part of what it said about the context.
      this.#context.ended(
        event.seq,
        event.receivedAt,
        event.outcome.kind === "completed",
      );
      this.#finish(turn, endOf(event.outcome));
      return;
    }
    turn.fold.see(event);
    // A message opened with this record: the transcript stands at the one before it, as the
    // next commit says.
    if (turn.fold.open !== undefined && turn.fold.open !== openBefore)
      this.#beforeOpen = before;
    this.#commit(turn);
    this.#pace(turn, event);
    this.#onChange(this);
  }

  /** Hand what the fold committed since last time to the store, in order, with where the machine's stream stands. */
  #commit(turn: Turn): void {
    const rows = turn.fold.take();
    // A message that committed is over: how fast it was written is a fact now, not an estimate.
    for (const row of rows)
      if (row.role === "assistant" && row === this.#measuring)
        this.#measure(turn.fold, row);
    const open = turn.fold.open;
    if (open !== this.#measuring) {
      // Another message is being written: its rate is measured anew. Until one is, the last
      // message's measured rate stands.
      this.#measuring = open;
      if (open !== undefined) this.#restart();
    }
    if (rows.length === 0) return;
    turn.rows.push(...rows);
    // Where the transcript stands for the store: through the record just folded when no message
    // is being written, and before the one being written otherwise. What went into that one is in
    // no row yet, so a host taking the session up again is to hear it from there: neither a piece
    // of it lost (the record skipped as folded), nor one folded twice.
    this.#onCommit(
      this,
      rows,
      turn.fold,
      turn.fold.open === undefined ? this.#remoteSeq : this.#beforeOpen,
    );
  }

  #finish(turn: Turn, end: RunEnd): void {
    // A turn the user asked to stop is stopped, however the machine ends it: by its own abort,
    // by the runtime going with its session (as from the SSH host's page), or by an error on the
    // way to either. Never failed: nothing was left for the model to fail at.
    if (end.status === "failed" && this.#stopping === turn)
      end = { status: "aborted" };
    turn.fold.end(end);
    this.#commit(turn);
    if (this.#stopping === turn) this.#stopping = undefined;
    if (this.#turn !== turn) return;
    this.#turn = undefined;
    this.#charged = turn.fold.charged;
    this.#context.end();
    this.#restart();
    turn.settle(end);
    this.#onChange(this);
    this.#armIdle();
  }

  async #outcome(turn: Turn): Promise<RunOutcome> {
    const end = await turn.done;
    return { end, rows: turn.rows };
  }

  /** The generation in flight: an estimate of its rate, once it has written for a moment. */
  #pace(turn: Turn, event: Event): void {
    const open = turn.fold.open;
    if (open === undefined || !OUTPUT.has(event.kind)) return;
    const now = Date.now();
    this.#lastOutputAt = now;
    if (this.#firstOutputAt === undefined) {
      this.#firstOutputAt = now;
      this.#nextEstimateAt = now + FIRST_RATE_AFTER;
      return;
    }
    if (now < this.#nextEstimateAt) return;
    // Each estimate waits as long again as the window it was measured over, up to a second, so
    // every new number rests on at least twice the output of the last one.
    const window = now - this.#firstOutputAt;
    this.#nextEstimateAt = now + Math.min(window, RATE_INTERVAL);
    this.#rate = {
      tokensPerSec: (estimateTokens(open) * 1000) / window,
      basis: "estimate",
    };
  }

  /** A message ended that had written: what the runtime reported says how fast it was. */
  #measure(fold: Fold, message: AssistantMessage): void {
    if (this.#firstOutputAt === undefined) return;
    const elapsed = this.#lastOutputAt - this.#firstOutputAt;
    this.#firstOutputAt = undefined;
    if (elapsed <= 0) return;
    // A runtime that reported no output leaves the generation counted from its text.
    const output = fold.reported(message) ? message.usage.output : 0;
    this.#rate =
      output > 0
        ? { tokensPerSec: (output * 1000) / elapsed, basis: "measured" }
        : {
            tokensPerSec: (estimateTokens(message) * 1000) / elapsed,
            basis: "estimate",
          };
  }

  /** Nothing is being written any more: the next message's rate is measured from nothing. */
  #restart(): void {
    this.#firstOutputAt = undefined;
    this.#nextEstimateAt = 0;
    this.#rate = null;
  }

  /** Count the idle time from now, until the process is let go. */
  #armIdle(): void {
    this.#disarmIdle();
    if (this.#gone) return;
    this.#idle = setTimeout(() => {
      this.#idle = undefined;
      if (!this.running) this.#onIdle(this);
    }, IDLE_MS);
    this.#idle.unref();
  }

  #disarmIdle(): void {
    if (this.#idle === undefined) return;
    clearTimeout(this.#idle);
    this.#idle = undefined;
  }
}

/** What `sessions.history` answers: a page of the transcript, oldest first. */
export interface SessionHistory {
  session: string;
  rows: ViewMessageRow[];
  hasMore?: boolean;
}

/**
 * The sessions the host keeps, and the runtime sessions it has open.
 */
export class Sessions {
  readonly #store: Store;
  readonly #wire: Wire;
  readonly #runtimes: Offering;
  readonly #agentOf: (agentId: string) => AgentSnapshot | undefined;
  readonly #primary: { id: string };
  /** The runtimes of an SSH machine, as thin clients of its remote program (`ssh/runtimes.ts`). */
  readonly #remote: (machineId: string) => RemoteRuntimes;
  readonly #warn: (message: string) => void;
  readonly #now: () => number;
  readonly #pricing: PriceCatalog;
  readonly #onUsage: ((record: SessionRecord) => void) | undefined;
  readonly #live = new Map<string, Live>();
  readonly #opening = new Map<string, Promise<Live>>();
  /** Processes being let go, by session: the next one waits for them. */
  readonly #lettingGo = new Map<string, Promise<void>>();
  readonly #shown = new Map<string, () => void>();
  /** The tasks of the sessions shown, by session: what `forgetTask` takes away. */
  readonly #tasksOf = new Map<string, string>();
  /**
   * What a task's session is owed once the run working in it is over, by session: its agent's
   * model or runtime changed under the run (`remodel`, `retireAgent`).
   */
  readonly #owed = new Map<string, () => void>();
  /**
   * Whether a runtime takes images, once it has been asked: `installation` runs a binary, and a
   * briefing asks on every wake. A failure is not kept — the machine may be reachable next time.
   */
  readonly #imageCap = new Map<string, boolean>();
  /** What serves the host's tools to a task's session; the task runner's, which is made after this. */
  readonly #taskTools:
    | ((agentId: string, taskId: string) => Promise<TaskToolServer | undefined>)
    | undefined;
  /**
   * What serves a chat session the tools it needs to dispatch work (`tasks/conversation-tools.ts`);
   * the task board's, which is made after this.
   */
  readonly #conversationTools:
    | ((
        agentId: string,
        conversationId: string,
      ) => Promise<TaskToolServer | undefined>)
    | undefined;

  constructor(
    store: Store,
    options: {
      wire: Wire;
      runtimes: Offering;
      agentOf: (agentId: string) => AgentSnapshot | undefined;
      /** This machine: an agent pinned to any other has its sessions there, over SSH. */
      primary: { id: string };
      remote: (machineId: string) => RemoteRuntimes;
      warn: (message: string) => void;
      now?: () => number;
      pricing?: PriceCatalog | undefined;
      onUsage?: ((record: SessionRecord) => void) | undefined;
      /** The host's tools for a task's session, by the agent and the task it is for. */
      taskTools?:
        | ((
            agentId: string,
            taskId: string,
          ) => Promise<TaskToolServer | undefined>)
        | undefined;
      /** The host's tools for a chat session, by the agent and the conversation it speaks in. */
      conversationTools?:
        | ((
            agentId: string,
            conversationId: string,
          ) => Promise<TaskToolServer | undefined>)
        | undefined;
    },
  ) {
    this.#store = store;
    this.#wire = options.wire;
    this.#runtimes = options.runtimes;
    this.#agentOf = options.agentOf;
    this.#primary = options.primary;
    this.#remote = options.remote;
    this.#warn = options.warn;
    this.#now = options.now ?? Date.now;
    this.#pricing = options.pricing ?? new PriceCatalog();
    this.#onUsage = options.onUsage;
    this.#taskTools = options.taskTools;
    this.#conversationTools = options.conversationTools;
  }

  /**
   * The session a run of a task works in. `existing` names the session the run carries on in: it
   * is that one, brought to the directory this run works in, unless it is gone (deleted, or moved
   * to another runtime with its agent) — then, and when nothing is named, a new one is made, which
   * is how a rerun starts afresh. The directory is the runner's to say: a run may work in a
   * worktree that was made again since the session's last turn.
   */
  forTask(input: {
    agent: AgentSnapshot;
    taskId: string;
    cwd: string;
    existing: string | null;
  }): SessionRecord {
    const { agent, taskId, cwd } = input;
    const earlier =
      input.existing === null ? undefined : this.get(input.existing);
    const kept =
      earlier !== undefined &&
      !earlier.retired &&
      earlier.taskId === taskId &&
      earlier.agentId === agent.id &&
      // An agent that changed runtime under a run of the task: the session is the old runtime's
      // until the run is over (`retireAgent`), and the next one opens the agent's.
      earlier.runtime === agent.runtime;
    if (kept) {
      if (earlier.cwd !== cwd) {
        earlier.cwd = cwd;
        this.#store.run(
          "UPDATE session SET cwd = ? WHERE id = ?",
          cwd,
          earlier.id,
        );
      }
      return earlier;
    }
    const now = this.#now();
    const record: SessionRecord = {
      id: newId(),
      agentId: agent.id,
      conversationId: null,
      taskId,
      runtime: agent.runtime,
      nativeId: null,
      cwd,
      model: modelIdOf(agent.model),
      retired: false,
      createdAt: now,
      updatedAt: now,
      lastSeq: 0,
      context: null,
      remoteSeq: null,
    };
    this.#insert(record);
    this.#show(record);
    return record;
  }

  /**
   * Whether a turn on this runtime may carry images. False when it declares none, or when it
   * cannot be asked: the briefing then names each image with why, and the prompt is not given
   * one it would refuse.
   */
  async takesImages(
    runtimeId: string,
    machineId?: string | null,
  ): Promise<boolean> {
    const machine = this.#machineNamed(machineId);
    const key = `${machine ?? "here"}:${runtimeId}`;
    const cached = this.#imageCap.get(key);
    if (cached !== undefined) return cached;
    try {
      const runtime = this.#runtimeOf(runtimeId, machine);
      if (runtime === undefined) return false;
      const installation = await this.#installed(
        runtime,
        { runtime: runtimeId },
        machine,
      );
      const images = declaredImages(runtime, installation);
      this.#imageCap.set(key, images);
      return images;
    } catch {
      return false;
    }
  }

  /**
   * What a runtime refuses when a session is opened on it, as its installed self says: whether,
   * for one, it takes the host's tools (`mcpServers`). Nothing when it cannot be asked. On
   * another machine than this one, it is asked there.
   */
  async refusedOf(
    runtimeId: string,
    machineId?: string | null,
  ): Promise<RefusedSessionOptions> {
    // This machine's is asked as this machine's, whatever name it was given.
    const machine = this.#machineNamed(machineId);
    const runtime = this.#runtimeOf(runtimeId, machine);
    if (runtime === undefined) return {};
    try {
      const installation = await this.#installed(runtime, {
        runtime: runtimeId,
      });
      const refused = refusalsOf(runtime, installation);
      // On an SSH machine the host's tools cross as a stdio server the machine starts
      // (`ssh/runtimes.ts`): a runtime that takes those, and no credentials with them, is given
      // them all the same.
      return machine === null
        ? refused
        : { ...refused, mcpServerCredentials: undefined };
    } catch {
      return {};
    }
  }

  /** A machine as named by a caller, when it is not this one: null for this one's (by id or unnamed). */
  #machineNamed(machineId: string | null | undefined): string | null {
    return machineId !== null &&
      machineId !== undefined &&
      machineId !== this.#primary.id
      ? machineId
      : null;
  }

  /** The machine an agent's sessions are on, when it is not this one: null for this one's. */
  #machineOf(agent: Pick<AgentSnapshot, "machineId">): string | null {
    return agent.machineId !== null && agent.machineId !== this.#primary.id
      ? agent.machineId
      : null;
  }

  /**
   * The runtime a session opens on: this machine's, or the thin client of an SSH machine's (which
   * is not there while the machine is not linked, and is said so as a page shows a refusal).
   */
  #runtimeOf(runtimeId: string, machineId: string | null): Runtime | undefined {
    if (machineId === null) return this.#runtimes.seats.get(runtimeId)?.runtime;
    const remote = this.#remote(machineId);
    remote.require();
    return remote.get(runtimeId);
  }

  /** Show every session a conversation's member points at, for clients that follow one. */
  showAll(): void {
    for (const row of this.#store.all<Row>(
      `SELECT ${COLUMNS} FROM session WHERE retired = 0`,
    ))
      this.#show(recordOf(row));
  }

  get(id: string): SessionRecord | undefined {
    const row = this.#store.get<Row>(
      `SELECT ${COLUMNS} FROM session WHERE id = ?`,
      id,
    );
    return row === undefined ? undefined : recordOf(row);
  }

  /** The session that holds an agent's side of a conversation now. */
  of(agentId: string, conversationId: string): SessionRecord | undefined {
    const row = this.#store.get<Row>(
      `SELECT ${COLUMNS} FROM session WHERE agent_id = ? AND conversation_id = ? AND retired = 0`,
      agentId,
      conversationId,
    );
    return row === undefined ? undefined : recordOf(row);
  }

  /** That session, made on the agent's first wake in the conversation. */
  ensure(
    agent: AgentSnapshot,
    conversationId: string,
    cwd: string,
  ): SessionRecord {
    const existing = this.of(agent.id, conversationId);
    if (existing !== undefined) return existing;
    const now = this.#now();
    const record: SessionRecord = {
      id: newId(),
      agentId: agent.id,
      conversationId,
      taskId: null,
      runtime: agent.runtime,
      nativeId: null,
      cwd,
      model: modelIdOf(agent.model),
      retired: false,
      createdAt: now,
      updatedAt: now,
      lastSeq: 0,
      context: null,
      remoteSeq: null,
    };
    this.#store.transaction(() => {
      this.#insert(record);
      // A conversation whose side went with its session (its runtime's was gone) points here again.
      this.#store.run(
        "UPDATE participant SET session_id = ? WHERE conversation_id = ? AND agent_id = ? AND session_id IS NULL",
        record.id,
        conversationId,
        agent.id,
      );
    });
    this.#show(record);
    return record;
  }

  /* ---------------------------------------------------------------- running */

  /**
   * The open runtime session for this one: the one already open, resumed, or newly opened. One
   * whose process ended between the turns is let go first, and the conversation is opened again:
   * what comes back is a session a turn can run in, and the one the caller keeps is the one that
   * runs (the runtime's own may be gone, and then it is a new session).
   */
  async open(
    record: SessionRecord,
    agent: AgentSnapshot,
    name: string,
  ): Promise<Live> {
    const open = this.#live.get(record.id);
    if (open !== undefined) {
      if (!open.gone) return open;
      await this.#letGo(open);
    }
    const opening = this.#opening.get(record.id);
    if (opening !== undefined) return await opening;
    const started = this.#openRuntime(record, agent, name).finally(() =>
      this.#opening.delete(record.id),
    );
    this.#opening.set(record.id, started);
    return await started;
  }

  /**
   * The turn a reply is: given to the runtime, folded on the way, ended as the runtime ended it.
   * The record the turn ran in is in the answer: the side may have moved to a new session on the way.
   *
   * `go` is asked once the runtime session is open and before it is given the words: a reply that
   * was stopped while the session was being opened says false there, and nothing is asked of the
   * runtime.
   */
  async run(
    record: SessionRecord,
    agent: AgentSnapshot,
    text: string,
    name: string,
    hooks: {
      go?: () => boolean;
      onStart?: (start: { runFrom: number; sessionId: string }) => void;
      /** Images for the turn's first prompt. A steer is never given any (`Live.steer`). */
      images?: readonly InputImage[];
    } = {},
  ): Promise<RunOutcome & { record: SessionRecord }> {
    let first = await this.open(record, agent, name);
    for (let attempt = 0; ; attempt++) {
      if (hooks.go !== undefined && !hooks.go())
        return { end: { status: "aborted" }, rows: [], record: first.record };
      try {
        const words =
          first.instructed || first.resumed
            ? text
            : withInstructions(text, agent);
        return {
          ...(await first.prompt(words, hooks.onStart, hooks.images ?? [])),
          record: first.record,
        };
      } catch (error) {
        // The process ended between the turns: open the conversation again, and give it the words.
        if (!(error instanceof Gone) || attempt > 0) throw error;
        await this.#letGo(first);
        first = await this.open(record, agent, name);
      }
    }
  }

  /** The runtime session that is open for this one, while one is. */
  live(recordId: string): Live | undefined {
    return this.#live.get(recordId);
  }

  /**
   * Take up again a session of an SSH machine that a host starting again finds there: the agent's
   * runtime session on the machine is attached from what the transcript stood at, and the turn
   * under way there, if any, is a turn of this host's until it ends (`outcome`; null where none
   * was). `tools` serves the host's tools to it again, as the ones it was opened with.
   * `gone` when the machine no longer has it, with why, in the machine's or the host's words.
   *
   * A turn that went on there while nobody read it is this host's, and its end is read now:
   * whether it is still going, or ended after the transcript stood (it used to be passed over,
   * and the run went on from the turn before it). A session that is over there is taken up all
   * the same where its turn so ended: what it said is kept on the machine until a host reads it
   * (a session with nothing under way is let go there when no host is connected). Nothing runs in
   * that session again: the next turn opens the conversation where it stood.
   */
  async rejoin(
    record: SessionRecord,
    agent: AgentSnapshot,
    tools?: TaskToolServer | undefined,
  ): Promise<
    | { live: Live; outcome: Promise<RunOutcome> | null }
    | { gone: true; why: string }
  > {
    const machineId = this.#machineOf(agent);
    if (machineId === null || record.nativeId === null)
      return { gone: true, why: "the session is not on an SSH machine" };
    const remote = this.#remote(machineId);
    const runtime = remote.get(record.runtime);
    if (runtime === undefined)
      return {
        gone: true,
        why: `${record.runtime} is not a runtime that SSH host has`,
      };
    let taken: Taken;
    try {
      taken = await remote.resume(
        runtime,
        record.nativeId,
        tools === undefined ? undefined : remote.servedOf(tools.server),
      );
    } catch (error) {
      return { gone: true, why: messageOf(error) };
    }
    const over = taken.reason ?? "the session is over on the machine";
    const ended = turnEndedIn(taken.session, record.remoteSeq);
    if (taken.dead && !ended) return { gone: true, why: over };
    const live = new Live({
      record,
      session: taken.session,
      resumed: true,
      instructed: true,
      warn: this.#warn,
      onCommit: (open, rows, fold, seq) =>
        this.#append(open.record, rows, fold, seq),
      onChange: (open) => this.#changed(open.record.id),
      onIdle: (open) => void this.#letGo(open),
      onContext: (open, saved) => this.#saveContext(open.record, saved),
      skipBefore: record.remoteSeq ?? -1,
      // The turn is begun before the replay, as one still going there is, so that what it said
      // from where the transcript stood is folded into it and not passed over.
      underWay: taken.underWay || ended,
      remote: true,
      closed: (handler) => remote.onClosed(handler),
      tools,
      // No installation in hand: the machine's runtime answers without reading one.
      images: declaredImages(runtime),
    });
    this.#live.set(record.id, live);
    this.#changed(record.id);
    // The replay was at the taking up: what the turn said is in the transcript. The session is
    // over there, and says so here as one ended under a host does.
    if (taken.dead) live.closed(over);
    return { live, outcome: live.rejoined };
  }

  /**
   * Let go of every session of an SSH machine that is open, as the host stops (`Live.detach`):
   * nothing is asked of the machine, the turns go on there, and whoever waited for one is let on
   * his own. A task's run that worked in one knows better than to take that for its end.
   */
  detachRemote(): void {
    for (const live of [...this.#live.values()])
      if (live.remote && !live.detached && !live.gone) this.#detach(live);
  }

  /** Words into the turn of this session, when one is under way and the runtime takes them. */
  async steer(recordId: string, text: string): Promise<boolean> {
    return (await this.#live.get(recordId)?.steer(text)) ?? false;
  }

  /** Stop the turn of this session, when one is under way. */
  async stop(recordId: string): Promise<void> {
    await this.#live.get(recordId)?.abort();
  }

  /**
   * A session of an SSH machine is about to be ended from the host's page
   * (`sshHosts.stopSession`), by the machine's id of it: the turn under way in it is stopped as
   * the user stopped it, so that the session's going ends it as stopped, not as failed. The board
   * is told of the same for a task's run that works in it (`tasks/index.ts`).
   */
  stopOnMachine(nativeId: string): void {
    for (const live of this.#live.values())
      if (live.record.nativeId === nativeId) void live.abort();
  }

  /**
   * Let an agent's runtime processes go, stopping any turn under way: it is being taken away, or
   * changed in how it answers. Resolves when every one of its turns has ended. The sessions in
   * `keep` are left alone: a run is working in them.
   */
  async releaseAgent(
    agentId: string,
    keep: readonly Live[] = [],
  ): Promise<void> {
    await Promise.all(
      [...this.#live.values()]
        .filter((one) => one.record.agentId === agentId && !keep.includes(one))
        .map((one) => this.#letGo(one)),
    );
  }

  /**
   * Start a conversation's sides over, each with an empty context: every session that holds one
   * is let go and retired, and each member's next wake opens a new one. What was said in them
   * stays where it is. Names the sessions that were cleared.
   */
  async clearConversation(conversationId: string): Promise<string[]> {
    const live = [...this.#live.values()].filter(
      (one) => one.record.conversationId === conversationId,
    );
    await Promise.all(live.map((one) => this.#letGo(one)));
    const records = this.#store
      .all<Row>(
        `SELECT ${COLUMNS} FROM session WHERE conversation_id = ? AND retired = 0`,
        conversationId,
      )
      .map(recordOf);
    this.#store.transaction(() => {
      this.#store.run(
        "UPDATE session SET retired = 1, updated_at = ? WHERE conversation_id = ? AND retired = 0",
        this.#now(),
        conversationId,
      );
      this.#store.run(
        "UPDATE participant SET session_id = NULL WHERE conversation_id = ?",
        conversationId,
      );
    });
    for (const record of records) {
      this.#hide(record.id);
      this.#changed(record.id);
    }
    return records.map((record) => record.id);
  }

  /**
   * The agent answers on another runtime now: every side it holds starts over on it. What the
   * old sessions said stays where it is.
   *
   * A task's session that a run is working in is left to the run, as eta leaves a busy session to
   * its next wake: stopped now, the run would be cut short, and retired now, the run's log would
   * be gone from under it. It is retired when the run is over (`runOver`).
   */
  retireAgent(agentId: string): void {
    const working = this.#workingOf(agentId);
    const { sql, ids } = except(working);
    const records = this.#store
      .all<Row>(
        `SELECT ${COLUMNS} FROM session WHERE agent_id = ? AND retired = 0${sql}`,
        agentId,
        ...ids,
      )
      .map(recordOf);
    this.#store.transaction(() => {
      this.#store.run(
        `UPDATE session SET retired = 1, updated_at = ? WHERE agent_id = ? AND retired = 0${sql}`,
        this.#now(),
        agentId,
        ...ids,
      );
      // The next wake makes a session on the new runtime and points the member at it. Its mark
      // goes back to the start with it: the new runtime's session was told nothing of what was
      // said here, so the member is shown the conversation again, its own replies among it.
      this.#store.run(
        "UPDATE participant SET session_id = NULL, last_seq = 0 WHERE agent_id = ?",
        agentId,
      );
    });
    for (const row of records) this.#hide(String(row.id));
    for (const record of records) this.#changed(record.id);
    for (const one of working)
      this.#owed.set(one.record.id, () => this.#retire(one));
  }

  /**
   * The agent's model changed. Its open processes are let go (when none is answering), so its
   * sides are opened again on the model; the rows say which. A task's session that a run is
   * working in is left to the run: it takes the model when the run is over (`runOver`), so the
   * task's next run opens on it.
   */
  async remodel(agentId: string, model: string | null): Promise<void> {
    const working = this.#workingOf(agentId);
    const { sql, ids } = except(working);
    this.#store.run(
      `UPDATE session SET model = ? WHERE agent_id = ? AND retired = 0${sql}`,
      model,
      agentId,
      ...ids,
    );
    for (const one of working)
      this.#owed.set(one.record.id, () => {
        // The run's turn may have left the model it ran on in the row: the row says the agent's.
        this.#store.run(
          "UPDATE session SET model = ? WHERE id = ?",
          model,
          one.record.id,
        );
        void this.#letGo(one);
      });
    await this.releaseAgent(agentId, working);
  }

  /**
   * The run that worked in this task's session is over. What its agent's change (of model, of
   * runtime) left for the session while the run was under way is done now.
   */
  runOver(sessionId: string): void {
    const owed = this.#owed.get(sessionId);
    if (owed === undefined) return;
    this.#owed.delete(sessionId);
    owed();
  }

  /**
   * Close every open runtime session; turns under way are stopped and end with them. What the end
   * of a run would have done for its session is done here first: no run is left to. A session of
   * an SSH machine is let go of and not ended (`Live.detach`): it goes on there, and the host that
   * starts after takes it up again.
   */
  async closeAll(): Promise<void> {
    for (const [sessionId, owed] of [...this.#owed]) {
      this.#owed.delete(sessionId);
      owed();
    }
    this.detachRemote();
    await Promise.all(
      [...this.#live.values()].map((live) => this.#letGo(live)),
    );
  }

  /** Let go of a session of an SSH machine as the host stops: nothing is asked of the machine. */
  #detach(live: Live): void {
    if (!this.#live.delete(live.record.id)) return;
    live.detach();
    this.#changed(live.record.id);
  }

  /**
   * The task is deleted, and the rows of its sessions with it. A runtime process still open for
   * one (its run ended, and the session was not idle long enough) is let go, and clients stop
   * following them: there is nothing left for them to read.
   */
  forgetTask(taskId: string): void {
    for (const [id, task] of [...this.#tasksOf])
      if (task === taskId) this.#hide(id);
    for (const one of [...this.#live.values()])
      if (one.record.taskId === taskId) void this.#letGo(one);
  }

  /**
   * The worktree the task's sessions were working in is gone: they are let go, since a process
   * whose working directory is not there any more has nowhere to be. The rows stay, and a client
   * keeps reading them — the task itself is untouched (`tasks/cleanup.ts`).
   */
  letGoTask(taskId: string): void {
    for (const one of [...this.#live.values()])
      if (one.record.taskId === taskId) void this.#letGo(one);
  }

  /**
   * The task's sessions of an agent that have a turn under way: a run is working in each. What is
   * done to the agent's other sessions waits for these until the run is over, since it would cut
   * the run short.
   */
  #workingOf(agentId: string): Live[] {
    return [...this.#live.values()].filter(
      (one) =>
        one.record.agentId === agentId &&
        one.record.taskId !== null &&
        one.running,
    );
  }

  /** Retire a session `retireAgent` left to a run: the row says so, clients stop following it, and what is open for it is let go. */
  #retire(live: Live): void {
    const { conversationId, agentId } = live.record;
    this.#store.transaction(() => {
      this.#store.run(
        "UPDATE session SET retired = 1, updated_at = ? WHERE id = ?",
        this.#now(),
        live.record.id,
      );
      // A run's session is its task's, not a conversation's; one that was a member's side after
      // all takes its mark back to the start as `retireAgent` does for the sides it retires
      // itself, so the member is told the conversation again. Only while the member still points
      // here: a session it was moved on to since is not this one's to undo.
      if (conversationId !== null)
        this.#store.run(
          "UPDATE participant SET session_id = NULL, last_seq = 0 WHERE conversation_id = ? AND agent_id = ? AND session_id = ?",
          conversationId,
          agentId,
          live.record.id,
        );
    });
    this.#hide(live.record.id);
    this.#changed(live.record.id);
    void this.#letGo(live);
  }

  /* ---------------------------------------------------------------- what a client reads */

  /**
   * The session, shown to clients: `resync` is how a client that follows one makes sure it is a
   * target. One that was retired is not followed any more (its side moved to another), and an id
   * the host never made is an error naming it.
   */
  require(id: string): SessionRecord {
    const record = this.get(id);
    if (record === undefined || record.retired)
      throw new Error(`no session is ${id}`);
    this.#show(record);
    return record;
  }

  core(record: SessionRecord): ViewCore {
    return (
      this.#live.get(record.id)?.core() ?? {
        session: record.id,
        cwd: record.cwd,
        running: false,
      }
    );
  }

  /** The newest rows of the transcript, oldest first, and how many are before them. */
  transcript(record: SessionRecord): TranscriptSection {
    const rows = this.#rows(record.id, undefined, TRANSCRIPT_WINDOW + 1);
    const hasMore = rows.length > TRANSCRIPT_WINDOW;
    const kept = (hasMore ? rows.slice(0, -1) : rows).map(viewRow).reverse();
    return {
      messages: kept,
      ...(hasMore ? { messagesBefore: (kept[0]?.seq ?? 1) - 1 } : {}),
    };
  }

  /** A page of rows before `beforeSeq` (the newest when omitted), oldest first. */
  history(
    record: SessionRecord,
    beforeSeq?: number,
    limit?: number,
  ): SessionHistory {
    const size = Math.min(Math.max(limit ?? 100, 1), 500);
    const rows = this.#rows(record.id, beforeSeq, size + 1);
    const hasMore = rows.length > size;
    return {
      session: record.id,
      rows: (hasMore ? rows.slice(0, -1) : rows).map(viewRow).reverse(),
      ...(hasMore ? { hasMore: true } : {}),
    };
  }

  /** A picture a view left out: the part at `index` of the message entry's content. */
  image(
    record: SessionRecord,
    entryId: string,
    index: number,
  ): { mimeType: string; data: string } | undefined {
    const row = this.#store.get<Row>(
      "SELECT message FROM session_entry WHERE session_id = ? AND entry_id = ?",
      record.id,
      entryId,
    );
    if (row === undefined) return undefined;
    const message = JSON.parse(row.message as string) as AgentMessage;
    const content =
      message.role === "user" || message.role === "toolResult"
        ? message.content
        : undefined;
    if (!Array.isArray(content)) return undefined;
    const part = content[index] as
      | { type?: string; mimeType?: string; data?: string }
      | undefined;
    return part?.type === "image" &&
      typeof part.mimeType === "string" &&
      typeof part.data === "string"
      ? { mimeType: part.mimeType, data: part.data }
      : undefined;
  }

  /** What the session cost so far: zero when the runtime has reported nothing. */
  usage(record: SessionRecord): Usage {
    const row = this.#store.get<Row>(
      "SELECT SUM(input) AS input, SUM(output) AS output, SUM(cache_read) AS cache_read, SUM(cache_write) AS cache_write, SUM(reasoning) AS reasoning, SUM(total) AS total, SUM(cost) AS cost FROM usage WHERE session_id = ?",
      record.id,
    );
    const count = (value: unknown): number =>
      typeof value === "number" ? value : 0;
    const input = count(row?.input);
    const output = count(row?.output);
    const cacheRead = count(row?.cache_read);
    const cacheWrite = count(row?.cache_write);
    const totalCost = count(row?.cost);
    return {
      ...emptyUsage(),
      input,
      output,
      cacheRead,
      cacheWrite,
      ...(typeof row?.reasoning === "number"
        ? { reasoning: row.reasoning }
        : {}),
      totalTokens: count(row?.total) || input + output + cacheRead + cacheWrite,
      cost: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: totalCost,
      },
    };
  }

  /** The model the session runs on, and the thinking level it was asked for. */
  model(record: SessionRecord): {
    id: string;
    thinkingLevel: ThinkingLevel;
    thinkingAsked: ThinkingLevel | null;
  } {
    const model = this.#live.get(record.id)?.model ?? record.model;
    const asked = (this.#agentOf(record.agentId)?.thinkingLevel ??
      null) as ThinkingLevel | null;
    return {
      id:
        model === null || model === ""
          ? `${record.runtime}:default`
          : `${record.runtime}:${model}`,
      thinkingLevel: asked ?? "off",
      thinkingAsked: asked,
    };
  }

  /** How full the model's context is (`context.ts`); between runs, and after a restart, the last reading. */
  context(record: SessionRecord): ContextReading {
    const live = this.#live.get(record.id);
    if (live !== undefined) return live.context();
    const saved = restored(
      record.context,
      `${record.runtime}:${record.model ?? "default"}`,
      this.#now(),
    );
    return {
      session: record.id,
      source: "oar",
      ...saved,
      runId: null,
      observation: "last-observed",
    };
  }

  /**
   * What the session's messages reported spending, summed: a counter no message reported is
   * null (never a zero that was not one), and one some reported is marked partial.
   */
  spend(record: SessionRecord): MemberSpend {
    const row = this.#store.get<Row>(
      "SELECT COUNT(*) AS messages, SUM(input) AS input, SUM(output) AS output, SUM(cache_read) + SUM(cache_write) AS cache, SUM(cache_reported) AS with_cache FROM usage WHERE session_id = ?",
      record.id,
    );
    const count = Number(row?.messages ?? 0);
    if (count === 0) return { input: null, output: null, cache: null };
    const cached = Number(row?.with_cache ?? 0);
    return {
      input: { value: Number(row?.input ?? 0), coverage: "complete" },
      output: { value: Number(row?.output ?? 0), coverage: "complete" },
      cache:
        cached === 0
          ? null
          : {
              value: Number(row?.cache ?? 0),
              coverage: cached === count ? "complete" : "partial",
            },
    };
  }

  /** Keep what a reading was, with the session: it is told the same after a restart. */
  #saveContext(record: SessionRecord, saved: ContextSaved): void {
    record.context = saved;
    this.#store.run(
      "UPDATE session SET context_used = ?, context_window = ?, context_observed_at = ?, context_model = ?, context_compacted_at = ?, context_reason = ? WHERE id = ?",
      ...contextOf(saved),
      record.id,
    );
  }

  /* ---------------------------------------------------------------- opening a runtime session */

  async #openRuntime(
    first: SessionRecord,
    agent: AgentSnapshot,
    name: string,
  ): Promise<Live> {
    // A process being let go still holds the conversation: the next one waits for it to be gone.
    await this.#lettingGo.get(first.id);
    const again = this.#live.get(first.id);
    if (again !== undefined) return again;

    const machineId = this.#machineOf(agent);
    const remote = machineId === null ? null : this.#remote(machineId);
    const runtime = this.#runtimeOf(first.runtime, machineId);
    if (runtime === undefined)
      throw new Unavailable(
        machineId === null
          ? `${first.runtime} is not a runtime this machine has`
          : `${first.runtime} is not a runtime that SSH host has`,
      );
    const installation = await this.#installed(runtime, first, machineId);
    // A level nobody asked for needs no list from the runtime (which can be slow to give one).
    const askEffort =
      agent.thinkingLevel === null
        ? undefined
        : effortFor(
            agent.thinkingLevel,
            remote === null
              ? await effortsFor(this.#runtimes, first.runtime, first.model)
              : await remote.effortsFor(first.runtime, first.model),
          );
    // A task's session is opened with the tools of its task (`taskTools`), a chat's with the ones
    // it dispatches work through (`conversationTools`); the two are not mixed.
    const tools =
      first.taskId !== null
        ? await this.#taskTools?.(first.agentId, first.taskId)
        : first.conversationId !== null
          ? await this.#conversationTools?.(first.agentId, first.conversationId)
          : undefined;
    this.#keepLaunchModel(first, agent.model);
    const options = this.#options(
      runtime,
      installation,
      first,
      agent,
      name,
      askEffort,
      tools,
    );
    let record = first;
    let started: { session: Session; instructed: boolean };
    try {
      try {
        started = await this.#startSession(
          runtime,
          installation,
          options,
          askEffort,
          record,
        );
      } catch (error) {
        if (record.nativeId === null || !isUnlistedResume(error))
          throw unavailable(record, error);
        this.#warn(
          `[sessions] ${record.runtime} no longer has session ${record.nativeId}; the conversation starts a new one`,
        );
        record = this.#replace(record);
        const afresh = this.#options(
          runtime,
          installation,
          record,
          agent,
          name,
          askEffort,
          tools,
        );
        started = await this.#startSession(
          runtime,
          installation,
          afresh,
          askEffort,
          record,
        );
      }
    } catch (error) {
      // No runtime session holds the host's tools that were served for this one, so they stop
      // being served: nobody is left listening on their port.
      await tools?.close().catch(() => undefined);
      throw error;
    }
    const { session } = started;
    const live = new Live({
      record,
      session,
      resumed: record.nativeId !== null,
      instructed: started.instructed,
      warn: this.#warn,
      onCommit: (open, rows, fold, seq) =>
        this.#append(open.record, rows, fold, seq),
      onChange: (open) => this.#changed(open.record.id),
      onIdle: (open) => void this.#letGo(open),
      onContext: (open, saved) => this.#saveContext(open.record, saved),
      tools,
      remote: remote !== null,
      images: options.images,
      ...(remote === null
        ? {}
        : { closed: (handler) => remote.onClosed(handler) }),
    });
    // What the runtime calls it is how the conversation is continued next time.
    record.nativeId = session.id;
    record.updatedAt = this.#now();
    this.#store.run(
      "UPDATE session SET native_id = ?, updated_at = ? WHERE id = ?",
      session.id,
      record.updatedAt,
      record.id,
    );
    this.#live.set(record.id, live);
    this.#changed(record.id);
    return live;
  }

  /** A stored display name is put back to the agent's id before the next launch. */
  #keepLaunchModel(record: SessionRecord, agentModel: string | null): void {
    const launch = modelForLaunch(record.model, agentModel);
    if (record.model === launch) return;
    record.model = launch;
    this.#store.run(
      "UPDATE session SET model = ? WHERE id = ?",
      launch,
      record.id,
    );
  }

  /**
   * What the runtime opens with: the directory, the model, the effort, the conversation to
   * continue, the agent's words as a system prompt where the runtime takes one, and, for a task's
   * session, the host's tools.
   */
  #options(
    runtime: Runtime,
    installation: AvailableInstallation,
    record: SessionRecord,
    agent: AgentSnapshot,
    name: string,
    effort: string | undefined,
    tools: TaskToolServer | undefined,
  ): {
    build: (kept: Kept) => SessionOptions;
    instructed: boolean;
    /** Whether a prompt on this runtime may carry images. */
    images: boolean;
  } {
    const refused = refusalsOf(runtime, installation);
    const disallowed = disallowedToolsFor(record.runtime, refused);
    // A task's session that would be opened without its tools could never report: it is not opened.
    if (record.taskId !== null && tools === undefined)
      throw new Unavailable(
        `a session on ${runtime.brand?.name ?? runtime.id} cannot be given the host's tools`,
      );
    const instructions = agent.instructions.trim();
    // A runtime that declares a continued session keeps the instructions it was opened with is
    // not told them again: some refuse the repeat, and what is saved stays in effect.
    const keeps =
      runtime.resumedSessionOptions?.appendSystemPrompt?.omitted === "saved";
    const instructed =
      instructions !== "" &&
      refused.appendSystemPrompt === undefined &&
      (record.nativeId === null || !keeps);
    const label = refused.name === undefined ? sessionName(name) : undefined;
    return {
      instructed,
      images: declaredImages(runtime, installation),
      build: (kept) => {
        const model = modelForLaunch(record.model, agent.model);
        return {
          cwd: record.cwd,
          ...(model === null ? {} : { model }),
          ...(kept.effort && effort !== undefined ? { effort } : {}),
          ...(record.nativeId === null ? {} : { resume: record.nativeId }),
          // Told on every open, continued or not: a continued conversation that is not told keeps
          // the words only until its next compaction, and then forgets them — unless the runtime
          // declares the saved ones stay (`keeps`), or answered that it would not take them.
          ...(kept.appendSystemPrompt && instructed
            ? { appendSystemPrompt: instructions }
            : {}),
          ...(label === undefined ? {} : { name: label }),
          ...(tools === undefined ? {} : { mcpServers: [tools.server] }),
          ...(disallowed === undefined ? {} : { disallowedTools: disallowed }),
        };
      },
    };
  }

  /**
   * The runtime session this record opens, with what the runtime took of it: an option refused at
   * open is left out and the open tried again, once per option, so that a runtime that says so
   * only in its answer does not fail the turn. What the agent's instructions cost is in
   * `instructed`: a turn opened without them says them itself (`Sessions.run`).
   */
  async #startSession(
    runtime: Runtime,
    installation: AvailableInstallation,
    options: {
      build: (kept: Kept) => SessionOptions;
      /** Whether the instructions were this open's to give at all. */
      instructed: boolean;
    },
    effort: string | undefined,
    record: SessionRecord,
  ): Promise<{ session: Session; instructed: boolean }> {
    // On an SSH machine the session is the machine's, opened for this record of it by name.
    const open =
      runtime instanceof ThinRuntime
        ? (built: SessionOptions) =>
            runtime.runtimes.open(runtime, installation, built, record.id)
        : (built: SessionOptions) => runtime.session(installation, built);
    const kept: Kept = { effort: true, appendSystemPrompt: true };
    for (;;) {
      try {
        return {
          session: await open(options.build(kept)),
          instructed: options.instructed && kept.appendSystemPrompt,
        };
      } catch (error) {
        // The model does not take the level (its list was stale, or it said nothing): the turn runs
        // on the model's own default rather than not at all.
        const refusedEffort =
          kept.effort &&
          effort !== undefined &&
          (error instanceof UnsupportedOptionError
            ? error.option === "effort"
            : error instanceof Error && error.message.includes(effort));
        if (refusedEffort) {
          kept.effort = false;
          this.#warn(
            `[sessions] ${record.runtime} would not take effort ${effort}; the session opens on the model's default`,
          );
          continue;
        }
        // The instructions a runtime would not be given twice: a continued session keeps the ones
        // it was opened with, and a new one is told them in the turn's words instead.
        const refusedInstructions =
          kept.appendSystemPrompt &&
          options.instructed &&
          error instanceof UnsupportedOptionError &&
          error.option === "appendSystemPrompt";
        if (!refusedInstructions) throw error;
        kept.appendSystemPrompt = false;
        this.#warn(
          record.nativeId === null
            ? `[sessions] ${record.runtime} would not take the agent's instructions; the turn says them itself`
            : `[sessions] ${record.runtime} would not take the agent's instructions again; it keeps the ones it was opened with`,
        );
      }
    }
  }

  async #installed(
    runtime: Runtime,
    record: Pick<SessionRecord, "runtime">,
    machineId: string | null = null,
  ): Promise<AvailableInstallation> {
    let found;
    try {
      found = await runtime.installation?.();
    } catch (error) {
      throw unavailable(record, error);
    }
    if (found?.kind === "available") return found;
    const where = machineId === null ? "this machine" : "that SSH host";
    throw new Unavailable(
      found?.kind === "not_found"
        ? `${runtime.brand.name} is not installed on ${where}`
        : found === undefined
          ? `${runtime.brand.name} cannot be looked for on ${where}`
          : `${runtime.brand.name} cannot run there: ${found.reason}`,
    );
  }

  /** The side of the conversation moves to a new session: the runtime's own is gone. */
  #replace(record: SessionRecord): SessionRecord {
    const now = this.#now();
    const next: SessionRecord = {
      ...record,
      id: newId(),
      nativeId: null,
      retired: false,
      createdAt: now,
      updatedAt: now,
      lastSeq: 0,
      context: null,
      remoteSeq: null,
    };
    this.#store.transaction(() => {
      this.#store.run(
        "UPDATE session SET retired = 1, updated_at = ? WHERE id = ?",
        now,
        record.id,
      );
      this.#insert(next);
      // The member keeps the new session, and its mark goes back to the start: this one was told
      // nothing of what was said before it, so its next wake is shown the conversation again.
      if (record.conversationId !== null)
        this.#store.run(
          "UPDATE participant SET session_id = ?, last_seq = 0 WHERE conversation_id = ? AND agent_id = ?",
          next.id,
          record.conversationId,
          record.agentId,
        );
    });
    this.#hide(record.id);
    this.#show(next);
    return next;
  }

  async #letGo(live: Live): Promise<void> {
    if (!this.#live.delete(live.record.id)) return;
    const letting = live
      .release()
      .catch((error: unknown) =>
        this.#warn(
          `[sessions] letting a runtime go failed: ${messageOf(error)}`,
        ),
      )
      .finally(() => this.#lettingGo.delete(live.record.id));
    this.#lettingGo.set(live.record.id, letting);
    this.#changed(live.record.id);
    await letting;
  }

  /* ---------------------------------------------------------------- the store */

  #insert(record: SessionRecord): void {
    this.#store.run(
      "INSERT INTO session (id, agent_id, conversation_id, task_id, runtime, native_id, cwd, model, retired, created_at, updated_at, last_seq, context_used, context_window, context_observed_at, context_model, context_compacted_at, context_reason, remote_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      record.id,
      record.agentId,
      record.conversationId,
      record.taskId,
      record.runtime,
      record.nativeId,
      record.cwd,
      record.model,
      record.retired ? 1 : 0,
      record.createdAt,
      record.updatedAt,
      record.lastSeq,
      ...contextOf(record.context),
      record.remoteSeq,
    );
  }

  /** Write what a turn committed, in order; usage rides with each assistant message that reported it. */
  #append(
    record: SessionRecord,
    rows: readonly AgentMessage[],
    fold: Fold,
    remoteSeq: number | null = null,
  ): void {
    const now = this.#now();
    this.#store.transaction(() => {
      let seq = record.lastSeq;
      for (const row of rows) {
        this.#store.run(
          "INSERT INTO session_entry (session_id, seq, entry_id, message, created_at) VALUES (?, ?, ?, ?, ?)",
          record.id,
          ++seq,
          newId(),
          JSON.stringify(row),
          row.timestamp,
        );
        if (row.role === "assistant") this.#noteUsage(record, row, fold, now);
      }
      // On an SSH machine's session, where its stream stands too: a host taking the session up
      // again folds nothing twice.
      this.#store.run(
        "UPDATE session SET last_seq = ?, updated_at = ?, remote_seq = COALESCE(?, remote_seq) WHERE id = ?",
        seq,
        now,
        remoteSeq,
        record.id,
      );
      record.lastSeq = seq;
      record.updatedAt = now;
      if (remoteSeq !== null) record.remoteSeq = remoteSeq;
    });
  }

  #noteUsage(
    record: SessionRecord,
    message: Extract<AgentMessage, { role: "assistant" }>,
    fold: Fold,
    at: number,
  ): void {
    const reported = modelAskedFor(message.model);
    if (reported !== null && record.model !== reported) {
      // An id the CLI named, kept for the next launch. A display name is not:
      // passing "Grok 4.7 256K High" back as `--model` is what Cursor refuses.
      record.model = reported;
      this.#store.run(
        "UPDATE session SET model = ? WHERE id = ?",
        reported,
        record.id,
      );
    }
    // A runtime that reported no total said nothing: that is no row, never a zero.
    if (!fold.reported(message)) return;
    const usage = message.usage;
    const priced = this.#pricing.price(
      record.runtime,
      message.model,
      {
        input: usage.input,
        output: usage.output,
        cacheRead: usage.cacheRead,
        cacheWrite: usage.cacheWrite,
        reasoning: usage.reasoning,
      },
      usage.cost.total > 0 ? usage.cost.total : undefined,
    );
    this.#store.run(
      "INSERT INTO usage (at, session_id, agent_id, conversation_id, provider, model, input, output, cache_read, cache_write, reasoning, total, cache_reported, cost, price_known, status, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      at,
      record.id,
      record.agentId,
      record.conversationId,
      record.runtime,
      message.model,
      usage.input,
      usage.output,
      usage.cacheRead,
      usage.cacheWrite,
      usage.reasoning ?? null,
      usage.totalTokens,
      fold.reportedCache(message) ? 1 : 0,
      priced.cost,
      priced.priceKnown ? 1 : 0,
      message.stopReason === "error"
        ? "error"
        : message.stopReason === "aborted"
          ? "aborted"
          : "ok",
      message.errorMessage ?? null,
    );
    this.#onUsage?.(record);
  }

  #rows(
    sessionId: string,
    beforeSeq: number | undefined,
    limit: number,
  ): Row[] {
    return beforeSeq === undefined
      ? this.#store.all<Row>(
          "SELECT seq, entry_id, message FROM session_entry WHERE session_id = ? ORDER BY seq DESC LIMIT ?",
          sessionId,
          limit,
        )
      : this.#store.all<Row>(
          "SELECT seq, entry_id, message FROM session_entry WHERE session_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?",
          sessionId,
          beforeSeq,
          limit,
        );
  }

  #show(record: SessionRecord): void {
    if (this.#shown.has(record.id)) return;
    // The row is read again each time: what a run changed (the model the runtime named, the
    // reading it kept) is in the row, not in the record this target was shown with.
    const now = (): SessionRecord => this.get(record.id) ?? record;
    if (record.taskId !== null) this.#tasksOf.set(record.id, record.taskId);
    this.#shown.set(
      record.id,
      publish(this.#wire, `sessions.${record.id}`, {
        core: () => this.core(now()),
        transcript: () => this.transcript(now()),
        usage: () => this.usage(now()),
        model: () => this.model(now()),
        context: () => this.context(now()),
        spend: () => this.spend(now()),
        // How fast the model writes, while a runtime session is open to be asked.
        rate: () => this.#live.get(record.id)?.rate() ?? null,
      }),
    );
  }

  #hide(sessionId: string): void {
    this.#shown.get(sessionId)?.();
    this.#shown.delete(sessionId);
    this.#tasksOf.delete(sessionId);
  }

  #changed(sessionId: string): void {
    this.#wire.push(`sessions.${sessionId}`);
  }
}

/**
 * The agent's standing instructions, for a runtime that takes no system prompt: said once, at the
 * start of the conversation, where the runtime's own history keeps them.
 */
function withInstructions(text: string, agent: AgentSnapshot): string {
  const instructions = agent.instructions.trim();
  return instructions === ""
    ? text
    : `[instructions: hold for this whole conversation]\n${instructions}\n[/instructions]\n\n${text}`;
}

function unavailable(
  record: Pick<SessionRecord, "runtime">,
  error: unknown,
): Unavailable {
  return new Unavailable(
    `${record.runtime} could not open the session: ${messageOf(error)}`,
    {
      cause: error,
    },
  );
}

/** The tail of a statement over some sessions, leaving out the ones named: a run is working in those. */
function except(sessions: readonly Live[]): { sql: string; ids: string[] } {
  const ids = sessions.map((one) => one.record.id);
  return {
    sql:
      ids.length === 0
        ? ""
        : ` AND id NOT IN (${ids.map(() => "?").join(", ")})`,
    ids,
  };
}
