/*
 * What a runtime did, retold in the message shapes the clients read (`AgentMessage`).
 *
 * Ported from eta's translator (`packages/eta-runtime-oar/src/translate.ts`, 0xfe-project/eta,
 * MIT; see VENDORED.md), which folds oar's events for eta's own kernel; this one keeps the rows
 * itself, because this host has no kernel.
 *
 * oar reports one fact per event: a piece of text, a tool call that started, its input, its end,
 * the turn's end, usage. A session hears runs as turns: a turn is one or more assistant messages
 * (its text, its thinking, its tool calls) and the results of those calls. So this folds the
 * runtime's facts into that shape as they arrive:
 *
 * - The first text, thought or tool call opens an assistant message; each fact after it grows the
 *   message it belongs to.
 * - The message ends when one of its tool calls comes back, when the runtime starts a message
 *   under another id, or when the turn ends. Ending it commits the row; a call's end also writes
 *   the tool-result row.
 * - Only the root agent's facts become the transcript. A runtime's own subagent works inside one
 *   of the root's tool calls, so its steps ride on that call's result as `details.children`.
 * - Usage is a running total from oar; a message costs what the total grew by since the last one.
 */
import type {
  CredentialProblem,
  Event,
  FailureClass,
  TokenTotals,
  ToolOutputPart,
} from "@botiverse/oar";
import type {
  AgentMessage,
  AssistantMessage,
  JsonValue,
  TextContent,
  ThinkingContent,
  ToolCall,
  ToolResultMessage,
  Usage,
  UserMessage,
} from "@eta/client-contracts";

type ToolResultContent = ToolResultMessage["content"];

/** A step a runtime's subagent took inside a root call: a tool it ran, or what it said. */
export type ChildStep =
  | {
      kind: "tool";
      id: string;
      name: string;
      input?: string;
      status: "running" | "completed" | "failed";
      output?: string;
      outputTruncated?: true;
      exitCode?: number | null;
    }
  | { kind: "text"; text: string };

/**
 * What a root call's tool result carries beside its content; absent when there is nothing. Plain
 * JSON, because it is stored with the row.
 */
export type ToolResultDetails = {
  exitCode?: number | null;
  children?: ChildStep[];
};

/** A subagent can run long; the log needs its shape, not every step or every byte. */
const MAX_CHILD_STEPS = 200;
const MAX_CHILD_OUTPUT = 4000;

/** What a run ended as, and why when it failed. */
export type RunEnd =
  | { status: "completed" }
  | { status: "aborted" }
  | {
      status: "failed";
      /** The runtime's own words, as they came: for the log and whoever looks further. */
      error: string;
      /** oar's class of the failure, when it was the runtime's turn that failed. */
      failure?: FailureClass | undefined;
      /** For a sign-in failure, which one it is when the runtime says. */
      credential?: CredentialProblem | undefined;
    };

export function emptyUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

/**
 * Whether a cumulative token report has reset below the previous baseline (for example after
 * context compaction or switching to a fresh native session).
 */
export function isCounterReset(
  before: TokenTotals | undefined,
  after: TokenTotals | undefined,
): boolean {
  if (before === undefined || after === undefined) return false;
  return (
    (after.input ?? 0) < (before.input ?? 0) ||
    (after.output ?? 0) < (before.output ?? 0) ||
    (after.cacheRead !== undefined &&
      before.cacheRead !== undefined &&
      after.cacheRead < before.cacheRead) ||
    (after.cacheWrite !== undefined &&
      before.cacheWrite !== undefined &&
      after.cacheWrite < before.cacheWrite)
  );
}

/**
 * What the running total grew by: the usage of whatever happened in between. A runtime that has
 * not reported a total yet has said nothing (`undefined`), which is told apart from zero.
 *
 * When a runtime's cumulative counter resets (e.g. after compaction or a fresh native session),
 * `after` is treated as a fresh delta from zero rather than clamped to 0, so tokens spent after
 * compaction are never lost.
 */
export function usageBetween(
  before: TokenTotals | undefined,
  after: TokenTotals | undefined,
): Usage | undefined {
  if (after === undefined) return undefined;
  const base = isCounterReset(before, after) ? undefined : before;
  const grew = (
    key: "input" | "output" | "reasoning" | "cacheRead" | "cacheWrite",
  ): number => Math.max(0, (after[key] ?? 0) - (base?.[key] ?? 0));
  const cacheRead = grew("cacheRead");
  const cacheWrite = grew("cacheWrite");
  // oar counts cache reads and writes as part of input; the clients count them beside it.
  const input = Math.max(0, grew("input") - cacheRead - cacheWrite);
  const output = grew("output");
  return {
    ...emptyUsage(),
    input,
    output,
    cacheRead,
    cacheWrite,
    ...(after.reasoning === undefined ? {} : { reasoning: grew("reasoning") }),
    totalTokens: input + output + cacheRead + cacheWrite,
  };
}

/** A call's arguments as an object: JSON when the runtime gave JSON, its words otherwise. */
export function argumentsOf(
  input: string | undefined,
): Record<string, JsonValue> {
  if (input === undefined || input.trim() === "") return {};
  try {
    const parsed: unknown = JSON.parse(input);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed))
      return parsed as Record<string, JsonValue>;
  } catch {
    // Not JSON: the runtime's words, kept as they are.
  }
  return { input };
}

/**
 * A tool result's parts as a tool-result message's content. A part oar does not recognize stays
 * in the content as its JSON too, so the model replaying the transcript still sees it.
 */
function resultContent(
  parts: readonly ToolOutputPart[] | undefined,
): ToolResultContent {
  const content: ToolResultContent = [];
  for (const part of parts ?? []) {
    if (part.type === "text") content.push({ type: "text", text: part.text });
    else if (part.type === "image")
      content.push({
        type: "image",
        data: part.data,
        mimeType: part.mediaType,
      });
    else content.push({ type: "text", text: JSON.stringify(part) });
  }
  return content;
}

interface OpenMessage {
  message: AssistantMessage;
  /** The runtime's id for the message, once it has named one. */
  nativeId: string | undefined;
}

interface PendingCall {
  name: string;
  /** The steps the runtime's subagent took inside this call, deeper subagents flattened in. */
  children: ChildStep[];
}

/**
 * One run's fold: from the prompt that opened it to the turn's end. What it commits goes to
 * `take()`; the message still being written is `streaming()`.
 */
export class Fold {
  readonly #runtime: string;
  #model: string;
  /** The running total the last message was charged up to. */
  #charged: TokenTotals | undefined;
  /** The running total the runtime reported last. */
  #reported: TokenTotals | undefined;
  #open: OpenMessage | undefined;
  readonly #pending = new Map<string, PendingCall>();
  #rows: AgentMessage[] = [];
  /**
   * The assistant messages that committed with a usage report, and whether that report told the
   * cache counters apart from the rest of the input; the others said nothing.
   */
  readonly #reportedOf = new WeakMap<object, { cache: boolean }>();
  /** Timestamps only move forward, so a client can tell the streamed message from a committed one. */
  #clock = 0;

  /**
   * @param charged the total charged before this run: usage is counted from the session's opening
   */
  constructor(
    runtime: string,
    model: string,
    charged: TokenTotals | undefined,
  ) {
    this.#runtime = runtime;
    this.#model = model;
    this.#charged = charged;
  }

  /** The model in effect, as the runtime last reported it (or as it was asked for). */
  get model(): string {
    return this.#model;
  }

  /** The total charged so far, for the next run of the same runtime session to start from. */
  get charged(): TokenTotals | undefined {
    return this.#charged;
  }

  /** The assistant message being written, by reference: the same object for as long as it is. */
  get open(): AssistantMessage | undefined {
    return this.#open?.message;
  }

  /** Whether a committed assistant message came with a usage report, so its `usage` is a fact and not a zero. */
  reported(message: AgentMessage): boolean {
    return this.#reportedOf.has(message);
  }

  /**
   * Whether a message that reported usage told the cache counters apart: then its cache numbers
   * are facts, and not a runtime that counts cache reads as part of the input and says no more.
   */
  reportedCache(message: AgentMessage): boolean {
    return this.#reportedOf.get(message)?.cache === true;
  }

  /** The rows committed since the last `take()`. */
  take(): AgentMessage[] {
    const rows = this.#rows;
    this.#rows = [];
    return rows;
  }

  /** The assistant message being written, while one is. */
  streaming(): AssistantMessage | undefined {
    const open = this.#open;
    return open === undefined ? undefined : structuredClone(open.message);
  }

  /** The run took words the user put into it (a steer). */
  user(text: string, at = this.#stamp()): UserMessage {
    const message: UserMessage = { role: "user", content: text, timestamp: at };
    this.#rows.push(message);
    return message;
  }

  see(event: Event): void {
    if (event.agentPath.length > 0) {
      this.#seeChild(event);
      return;
    }
    switch (event.kind) {
      case "text_delta":
        this.#text(event.text, event.messageId);
        break;
      case "reasoning":
        if (event.content.kind === "text")
          this.#thinking(event.content.text, event.messageId);
        else if (event.content.kind === "redacted")
          this.#thinking("", event.messageId, true);
        break;
      case "tool_call_started":
        this.#callStarted(event.callId, event.tool, event.input);
        break;
      case "tool_call_input":
        this.#callInput(event.callId, event.input);
        break;
      case "tool_call_ended":
        this.#callEnded(
          event.callId,
          event.content,
          event.result === "failed",
          event.exitCode,
        );
        break;
      case "usage":
        if (event.usage.tokens !== undefined)
          this.#reported = event.usage.tokens;
        break;
      case "model":
        this.#model = event.model;
        break;
      default:
        break;
    }
  }

  /**
   * The run's turn ended: the message in flight ends with it. A call that never came back gets a
   * result that says so, or the transcript would hold a call nobody answered.
   */
  end(end: RunEnd): void {
    this.#close(
      end.status === "aborted"
        ? "aborted"
        : end.status === "failed"
          ? "error"
          : "stop",
      end.status === "failed" ? end.error : undefined,
    );
    for (const [callId, call] of [...this.#pending]) {
      this.#result(
        callId,
        call,
        [
          {
            type: "text",
            text:
              end.status === "aborted"
                ? "The call was stopped with the turn."
                : end.status === "failed"
                  ? "The call ended with the failed turn."
                  : "The runtime reported no result for this call.",
          },
        ],
        true,
        {},
      );
    }
  }

  #stamp(): number {
    this.#clock = Math.max(Date.now(), this.#clock + 1);
    return this.#clock;
  }

  #takeUsage(): { usage: Usage; cache: boolean } | undefined {
    const report = this.#reported;
    this.#reported = undefined;
    if (report === undefined) return undefined;
    // Asked of the report alone: a baseline that once named the cache does not make this
    // message's zeros facts.
    const cache =
      report.cacheRead !== undefined || report.cacheWrite !== undefined;
    const reset = isCounterReset(this.#charged, report);
    const usage = usageBetween(this.#charged, report);
    // On a counter reset, start the new baseline from this report; otherwise keep optional
    // counters that may disappear temporarily.
    this.#charged = reset ? { ...report } : { ...this.#charged, ...report };
    return { usage: usage!, cache };
  }

  #ensure(nativeId: string | undefined): OpenMessage {
    const open = this.#open;
    if (open !== undefined) {
      // A message under another id is the runtime's next message, not more of this one.
      if (
        nativeId === undefined ||
        open.nativeId === undefined ||
        open.nativeId === nativeId
      ) {
        open.nativeId ??= nativeId;
        return open;
      }
      this.#close("stop");
    }
    const message: AssistantMessage = {
      role: "assistant",
      content: [],
      api: `oar-${this.#runtime}`,
      provider: this.#runtime,
      model: this.#model,
      usage: emptyUsage(),
      stopReason: "stop",
      timestamp: this.#stamp(),
    };
    this.#open = { message, nativeId };
    return this.#open;
  }

  #text(text: string, nativeId: string | undefined): void {
    const open = this.#ensure(nativeId);
    const blocks = open.message.content;
    const last = blocks[blocks.length - 1];
    if (last?.type !== "text") blocks.push({ type: "text", text: "" });
    (blocks[blocks.length - 1] as TextContent).text += text;
  }

  #thinking(
    text: string,
    nativeId: string | undefined,
    redacted = false,
  ): void {
    const open = this.#ensure(nativeId);
    const blocks = open.message.content;
    const last = blocks[blocks.length - 1];
    if (last?.type !== "thinking" || redacted)
      blocks.push({
        type: "thinking",
        thinking: "",
        ...(redacted ? { redacted: true } : {}),
      });
    (blocks[blocks.length - 1] as ThinkingContent).thinking += text;
  }

  #callStarted(callId: string, tool: string, input: string | undefined): void {
    const open = this.#ensure(undefined);
    open.message.content.push({
      type: "toolCall",
      id: callId,
      name: tool,
      arguments: argumentsOf(input),
    });
    this.#pending.set(callId, { name: tool, children: [] });
  }

  #callIndex(callId: string): number {
    return (
      this.#open?.message.content.findIndex(
        (block) => block.type === "toolCall" && block.id === callId,
      ) ?? -1
    );
  }

  /** The whole input once the runtime has it, in place of the fragments it started with. */
  #callInput(callId: string, input: string): void {
    const index = this.#callIndex(callId);
    const open = this.#open;
    if (open === undefined || index < 0) return;
    (open.message.content[index] as ToolCall).arguments = argumentsOf(input);
  }

  #callEnded(
    callId: string,
    said: readonly ToolOutputPart[] | undefined,
    failed: boolean,
    exitCode: number | null | undefined,
  ): void {
    // The call came back: the message that made it is over.
    if (this.#callIndex(callId) >= 0) this.#close("toolUse");
    const call = this.#pending.get(callId);
    if (call === undefined) return;
    this.#result(callId, call, resultContent(said), failed, {
      ...(exitCode === undefined ? {} : { exitCode }),
    });
  }

  #result(
    callId: string,
    call: PendingCall,
    content: ToolResultContent,
    isError: boolean,
    reported: ToolResultDetails,
  ): void {
    this.#pending.delete(callId);
    const details: ToolResultDetails = {
      ...reported,
      ...(call.children.length === 0 ? {} : { children: call.children }),
    };
    const result: ToolResultMessage = {
      role: "toolResult",
      toolCallId: callId,
      toolName: call.name,
      content,
      ...(Object.keys(details).length === 0 ? {} : { details }),
      isError,
      timestamp: this.#stamp(),
    };
    this.#rows.push(result);
  }

  /** A subagent's fact, kept as a step of the root call it works inside. */
  #seeChild(event: Event): void {
    const parent = event.agentPath[0];
    const call = parent === undefined ? undefined : this.#pending.get(parent);
    if (call === undefined) return;
    const steps = call.children;
    const add = (step: ChildStep): void => {
      if (steps.length < MAX_CHILD_STEPS) steps.push(step);
    };
    const toolStep = (
      id: string,
    ): Extract<ChildStep, { kind: "tool" }> | undefined => {
      for (let at = steps.length - 1; at >= 0; at--) {
        const step = steps[at];
        if (step?.kind === "tool" && step.id === id) return step;
      }
      return undefined;
    };
    switch (event.kind) {
      case "tool_call_started":
        add({
          kind: "tool",
          id: event.callId,
          name: event.tool,
          ...(event.input === undefined ? {} : { input: event.input }),
          status: "running",
        });
        break;
      case "tool_call_input": {
        const step = toolStep(event.callId);
        if (step !== undefined) step.input = event.input;
        break;
      }
      case "tool_call_input_delta": {
        const step = toolStep(event.callId);
        if (step !== undefined)
          step.input = `${step.input ?? ""}${event.delta}`;
        break;
      }
      case "tool_call_ended": {
        const step = toolStep(event.callId);
        if (step === undefined) break;
        step.status = event.result === "failed" ? "failed" : "completed";
        const output = (event.content ?? [])
          .flatMap((part) => (part.type === "text" ? [part.text] : []))
          .join("\n");
        if (output.length > MAX_CHILD_OUTPUT) {
          step.output = output.slice(0, MAX_CHILD_OUTPUT);
          step.outputTruncated = true;
        } else if (output !== "") step.output = output;
        if (event.exitCode !== undefined) step.exitCode = event.exitCode;
        break;
      }
      case "text_delta": {
        const last = steps[steps.length - 1];
        if (last?.kind === "text") last.text += event.text;
        else add({ kind: "text", text: event.text });
        break;
      }
      default:
        break;
    }
  }

  #close(
    stopReason: AssistantMessage["stopReason"],
    errorMessage?: string,
  ): void {
    const open = this.#open;
    if (open === undefined) return;
    this.#open = undefined;
    const message = open.message;
    message.model = this.#model;
    message.stopReason =
      stopReason === "stop" &&
      message.content.some((block) => block.type === "toolCall")
        ? "toolUse"
        : stopReason;
    if (errorMessage !== undefined) message.errorMessage = errorMessage;
    const reported = this.#takeUsage();
    if (reported !== undefined) {
      message.usage = reported.usage;
      this.#reportedOf.set(message, { cache: reported.cache });
    }
    this.#rows.push(message);
  }
}
