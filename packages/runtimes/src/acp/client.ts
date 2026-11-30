/*
 * The client half of ACP (Agent Client Protocol) over stdio, written here rather than taken from
 * a package: the surface a host needs is four calls wide (`initialize`, `session/new`,
 * `session/prompt`, `session/load`), and the protocol is a JSON-RPC 2.0 message to a line, so a
 * library's version would buy types not certainty. Agents answer `session/update` notifications
 * as they work and may ask the client for something mid-turn (`session/request_permission`), so
 * both directions are wired: `onEvent` takes the notifications, `onCall` answers the requests.
 *
 * One `AcpAgent` is one child process and outlives many turns; a session's id comes back from
 * `session/new` and is what `session/load` takes to continue it after the process is gone.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";

/** How long a `close()` waits for the child to go on its own before it is made to. */
const CLOSE_MS = 2_000;
/** Then how long it has to go after SIGTERM before SIGKILL. */
const KILL_MS = 1_000;
const STDERR_CAP = 8 * 1024;

/** A request the agent answered with an error, or one this client refused. */
export class AcpError extends Error {
  readonly method: string;
  readonly code: number;
  readonly data: unknown;

  constructor(method: string, code: number, message: string, data?: unknown) {
    super(message);
    this.name = "AcpError";
    this.method = method;
    this.code = code;
    this.data = data;
  }
}

/** The child ended: it is the answer `exit()` gives, and why later calls fail. */
export interface AcpExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

/** Where a notification or a request from the agent goes. */
export type AcpEventHandler = (
  method: string,
  params: Record<string, unknown>,
) => void;

/**
 * What the agent asks the client: a method, its params, and the answer to send back. Throwing
 * answers JSON-RPC's internal error; returning undefined answers `null`.
 */
export type AcpCallHandler = (
  method: string,
  params: Record<string, unknown>,
) => unknown | Promise<unknown>;

export interface AcpAgentOptions {
  readonly command: string;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  /** Arguments before the protocol starts; fixed by the caller, never by a session. */
  readonly args?: readonly string[];
}

/** What a JSON-RPC message is answered under: ours are numbers, an agent's may be a string. */
type JsonRpcId = number | string;

interface Pending {
  readonly method: string;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout | undefined;
}

export class AcpAgent {
  #child: ChildProcess;
  #pending = new Map<JsonRpcId, Pending>();
  #next = 1;
  #stderr: string[] = [];
  #stderrBytes = 0;
  #onEvent: AcpEventHandler | undefined;
  #onCall: AcpCallHandler | undefined;
  #exit: AcpExit | undefined;
  #closing = false;
  readonly #ended: Promise<AcpExit>;
  #settle: (exit: AcpExit) => void = () => undefined;

  private constructor(options: AcpAgentOptions) {
    this.#child = spawn(options.command, [...(options.args ?? [])], {
      cwd: options.cwd,
      env: options.env,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.#ended = new Promise<AcpExit>((resolve) => {
      this.#settle = resolve;
    });
    this.#child.stdin?.on("error", () => undefined);
    this.#child.stderr?.on("data", (chunk: Buffer) => {
      this.#stderrBytes += chunk.length;
      if (this.#stderrBytes <= STDERR_CAP)
        this.#stderr.push(chunk.toString("utf8"));
    });
    if (this.#child.stdout !== null && this.#child.stdout !== undefined) {
      const lines = createInterface({ input: this.#child.stdout });
      lines.on("line", (line) => this.#line(line));
    }
    this.#child.on("error", (error) => this.#end(null, null, error.message));
    this.#child.on("close", (code, signal) => this.#end(code, signal));
  }

  static start(options: AcpAgentOptions): AcpAgent {
    return new AcpAgent(options);
  }

  /** What the agent wrote to stderr, for the sentence a failed turn carries. */
  stderr(): string {
    return this.#stderr.join("").trim();
  }

  onEvent(handler: AcpEventHandler): void {
    this.#onEvent = handler;
  }

  onCall(handler: AcpCallHandler): void {
    this.#onCall = handler;
  }

  /** Ask the agent, and wait for its answer; `timeoutMs` bounds the wait, not the work. */
  request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<unknown> {
    if (this.#exit !== undefined) {
      return Promise.reject(this.#gone(method));
    }
    const id = this.#next++;
    return new Promise<unknown>((resolve, reject) => {
      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(() => {
              this.#pending.delete(id);
              reject(new AcpError(method, 0, `${method} timed out`));
            }, timeoutMs);
      // A hundred-second wait on an agent that may never answer is not a reason to keep the
      // host's loop alive after everything else is done.
      timer?.unref();
      this.#pending.set(id, { method, resolve, reject, timer });
      this.#write({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: Record<string, unknown>): void {
    if (this.#exit !== undefined) return;
    this.#write({ jsonrpc: "2.0", method, params });
  }

  /** The child's end, whether this client asked for it or not. */
  exit(): Promise<AcpExit> {
    return this.#ended;
  }

  get exited(): boolean {
    return this.#exit !== undefined;
  }

  /**
   * Stop the child: end its stdin and let it go, then SIGTERM, then SIGKILL its process group
   * (an agent starts MCP servers of its own, and they must go too).
   */
  async close(): Promise<void> {
    if (this.#exit !== undefined) return;
    this.#closing = true;
    this.#child.stdin?.end();
    const exited = await Promise.race([
      this.#ended.then(() => true),
      delay(CLOSE_MS).then(() => false),
    ]);
    if (exited) return;
    this.#signal("SIGTERM");
    const stopped = await Promise.race([
      this.#ended.then(() => true),
      delay(KILL_MS).then(() => false),
    ]);
    if (stopped) return;
    this.#signal("SIGKILL");
    await this.#ended;
  }

  /** Kill at once: what an abort of an unresponsive agent comes to. */
  kill(): void {
    this.#signal("SIGKILL");
  }

  #signal(signal: NodeJS.Signals): void {
    const pid = this.#child.pid;
    if (pid === undefined) return;
    try {
      if (process.platform !== "win32") process.kill(-pid, signal);
      else this.#child.kill(signal);
    } catch {
      try {
        this.#child.kill(signal);
      } catch {
        // already gone
      }
    }
  }

  #write(message: Record<string, unknown>): void {
    const stdin = this.#child.stdin;
    if (stdin === null || stdin === undefined || stdin.destroyed) return;
    try {
      stdin.write(`${JSON.stringify(message)}\n`);
    } catch {
      // A write to a dying child is answered by its exit, not here.
    }
  }

  #line(line: string): void {
    const trimmed = line.trim();
    if (trimmed === "") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    const message = asObject(parsed);
    if (message === undefined) return;
    const id =
      typeof message.id === "number" || typeof message.id === "string"
        ? (message.id as JsonRpcId)
        : undefined;
    const method =
      typeof message.method === "string" ? message.method : undefined;
    const params = asObject(message.params) ?? {};
    if (method !== undefined && id !== undefined) {
      void this.#answer(id, method, params);
      return;
    }
    if (method !== undefined) {
      this.#onEvent?.(method, params);
      return;
    }
    if (id === undefined) return;
    const pending = this.#pending.get(id);
    if (pending === undefined) return;
    this.#pending.delete(id);
    if (pending.timer !== undefined) clearTimeout(pending.timer);
    const error = asObject(message.error);
    if (error !== undefined) {
      pending.reject(
        new AcpError(
          pending.method,
          number(error.code) ?? 0,
          typeof error.message === "string"
            ? error.message
            : "the agent refused",
          error.data,
        ),
      );
      return;
    }
    pending.resolve(message.result);
  }

  async #answer(
    id: JsonRpcId,
    method: string,
    params: Record<string, unknown>,
  ): Promise<void> {
    const handler = this.#onCall;
    if (handler === undefined) {
      this.#write({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `no client handler for ${method}` },
      });
      return;
    }
    try {
      const result = await handler(method, params);
      this.#write({ jsonrpc: "2.0", id, result: result ?? null });
    } catch (error) {
      this.#write({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32603,
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  #end(
    code: number | null,
    signal: NodeJS.Signals | null,
    reason?: string,
  ): void {
    if (this.#exit !== undefined) return;
    this.#exit = { code, signal };
    for (const [id, pending] of this.#pending) {
      this.#pending.delete(id);
      if (pending.timer !== undefined) clearTimeout(pending.timer);
      pending.reject(
        new AcpError(
          pending.method,
          0,
          reason === undefined
            ? `${pending.method} ended: the agent exited`
            : `${pending.method} ended: ${reason}`,
        ),
      );
    }
    this.#settle(this.#exit);
  }

  #gone(method: string): AcpError {
    const exit = this.#exit;
    const how =
      exit === undefined
        ? ""
        : exit.signal !== null
          ? ` (${exit.signal})`
          : exit.code !== null
            ? ` (exit ${exit.code})`
            : "";
    const detail = this.stderr();
    return new AcpError(
      method,
      0,
      this.#closing
        ? `${method} ended: the session was released`
        : `${method} ended: the agent is gone${how}${detail === "" ? "" : `: ${detail}`}`,
    );
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}

export function asObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

export function string(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function array(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}
