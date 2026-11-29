/*
 * The wire protocol between the Setsuna host and its remote program (`apps/remote`): what a
 * connection carries, framed for `ssh`'s stdio.
 *
 * The framing is orca's first-generation relay's (stablyai/orca, MIT, at the commit in
 * `scripts/vendor/ORCA_COMMIT`; its notice is kept whole in `scripts/vendor/orca-LICENSE`),
 * `src/main/ssh/protocol/remote-frame-protocol.ts`: a 13-byte header, `type` (one byte), `id`
 * (u32 BE), `ack` (u32 BE) and `length` (u32 BE), then the payload. A `Regular` frame carries
 * one JSON-RPC 2.0 message; a `KeepAlive` frame has no payload. orca's relay is not built any
 * more and its desktop side is Electron-bound; the format is a few lines, written out here.
 *
 * `id` is the sender's count of the frames it has sent on this connection (1, 2, 3, ...), so
 * the other end can tell whether anything went missing. `ack` is how many `session.record`
 * frames the sender has applied to its own kernel: the daemon sends records up to a window
 * past what the host has acknowledged, which is the backpressure of this protocol.
 *
 * Before the first frame the relay prints one line, the sentinel, so that the host can tell a
 * live relay from the noise a login script prints, from a relay that found no daemon, and from
 * a machine where the program could not even start.
 */
import { StringDecoder } from "node:string_decoder";

/** The protocol's major version: a daemon of another one is not spoken to. */
export const PROTOCOL = 1;

/** What the relay prints first when it is joined to the daemon. */
export const SENTINEL = "SETSUNA-REMOTE v1 READY\n";
/** What it prints instead when there is no daemon to join (`<why>`: `no-daemon`, `socket`). */
export const SENTINEL_REFUSED = "SETSUNA-REMOTE v1 REFUSED";
/** Noise a login script may print before the sentinel. */
export const MAX_PREAMBLE = 64 * 1024;
/** How long the host waits for the sentinel. */
export const SENTINEL_MS = 15_000;

export const HEADER = 13;
export const FrameType = { Regular: 1, Handshake: 2, KeepAlive: 9 } as const;
/** The most one frame's payload may hold (orca's relay allowed 16 MiB; records are far smaller). */
export const MAX_FRAME = 4 * 1024 * 1024;
/** The most an incompletely read frame may leave in the decoder before the connection is bad. */
export const MAX_RETAINED = MAX_FRAME + HEADER + 1024 * 1024;
/** How often each end sends a keepalive frame, and how long without any frame ends the connection. */
export const KEEPALIVE_MS = 5_000;
export const TIMEOUT_MS = 20_000;

/** JSON-RPC 2.0 error codes of this protocol (its own codes start at -32001). */
export const ErrorCode = {
  gap: -32001,
  unknown_session: -32002,
  unknown_bridge: -32003,
  unknown_runtime: -32004,
  runtime_error: -32005,
  already_exists: -32006,
  busy: -32007,
  bad_request: -32008,
  bridge_disconnected: -32009,
} as const;

export interface Frame {
  readonly type: number;
  readonly id: number;
  readonly ack: number;
  readonly payload: Buffer;
}

export type JsonRpcId = number | string | null;
export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: Record<string, unknown>;
}
export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}
export interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: Record<string, unknown>;
}
export type JsonRpcMessage =
  | JsonRpcRequest
  | JsonRpcResponse
  | JsonRpcNotification;

export function encodeFrame(
  type: number,
  id: number,
  ack: number,
  payload: Buffer | string,
): Buffer {
  const body =
    typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
  if (body.length > MAX_FRAME)
    throw new Error(`frame too large: ${body.length} > ${MAX_FRAME}`);
  const header = Buffer.alloc(HEADER);
  header[0] = type;
  header.writeUInt32BE(id >>> 0, 1);
  header.writeUInt32BE(ack >>> 0, 5);
  header.writeUInt32BE(body.length, 9);
  return Buffer.concat([header, body]);
}

export function encodeJson(
  message: JsonRpcMessage,
  id: number,
  ack: number,
): Buffer {
  return encodeFrame(FrameType.Regular, id, ack, JSON.stringify(message));
}

/** One frame's payload as a message; what is not JSON-RPC 2.0 throws. */
export function parseJson(payload: Buffer): JsonRpcMessage {
  const message = JSON.parse(payload.toString("utf8")) as JsonRpcMessage;
  if (message.jsonrpc !== "2.0")
    throw new Error(`not JSON-RPC 2.0: ${String(message.jsonrpc)}`);
  return message;
}

export interface FrameDecoderOptions {
  /** Called when the decoder has more complete frames than it hands out in one feed(). */
  pause?: () => void;
  resume?: () => void;
  /** Complete frames handed out per feed() before pausing, so one connection cannot monopolize the loop. */
  maxFramesPerTurn?: number;
}

/**
 * Incremental reader of the framing. Synchronous: `feed()` returns every complete frame in
 * order. Past `maxFramesPerTurn` the frames left stay buffered and `pause()` is called once;
 * the caller goes on with `flush()`, which hands out the rest and calls `resume()` when drained.
 * A frame announcing more than `MAX_FRAME` bytes, or more than `MAX_RETAINED` bytes held, is an
 * error: the connection is not usable and must be reopened.
 */
export class FrameDecoder {
  #buffer: Buffer = Buffer.alloc(0);
  #paused = false;
  readonly maxFramesPerTurn: number;
  readonly #pause: (() => void) | undefined;
  readonly #resume: (() => void) | undefined;
  constructor(options: FrameDecoderOptions = {}) {
    this.maxFramesPerTurn = options.maxFramesPerTurn ?? 256;
    this.#pause = options.pause;
    this.#resume = options.resume;
  }

  /** Bytes held right now. */
  get buffered(): number {
    return this.#buffer.length;
  }

  reset(): void {
    this.#buffer = Buffer.alloc(0);
    this.#paused = false;
  }

  feed(chunk: Buffer): Frame[] {
    if (chunk.length > 0)
      this.#buffer =
        this.#buffer.length === 0
          ? chunk
          : Buffer.concat([this.#buffer, chunk]);
    if (this.#buffer.length > MAX_RETAINED)
      throw new Error(
        `frame decoder retained-input limit exceeded: ${this.#buffer.length}`,
      );
    return this.take();
  }

  /** Hand out frames left buffered by an earlier `feed()`. */
  flush(): Frame[] {
    const frames = this.take();
    if (this.#paused && this.#buffer.length < HEADER) {
      this.#paused = false;
      this.#resume?.();
    }
    return frames;
  }

  /** A complete frame is waiting: the caller should keep flushing. */
  get hasPending(): boolean {
    return (
      this.#buffer.length >= HEADER &&
      this.#buffer.length >= HEADER + (this.#buffer.readUInt32BE(9) ?? 0)
    );
  }

  take(): Frame[] {
    const frames: Frame[] = [];
    while (this.#buffer.length >= HEADER) {
      const length = this.#buffer.readUInt32BE(9) ?? 0;
      if (length > MAX_FRAME)
        throw new Error(`frame payload too large: ${length}`);
      if (this.#buffer.length < HEADER + length) break;
      const type = this.#buffer[0] ?? 0;
      const id = this.#buffer.readUInt32BE(1) ?? 0;
      const ack = this.#buffer.readUInt32BE(5) ?? 0;
      const payload = Buffer.from(
        this.#buffer.subarray(HEADER, HEADER + length),
      );
      this.#buffer = this.#buffer.subarray(HEADER + length);
      frames.push({ type, id, ack, payload });
      if (
        frames.length >= this.maxFramesPerTurn &&
        this.#buffer.length >= HEADER
      ) {
        if (!this.#paused) {
          this.#paused = true;
          this.#pause?.();
        }
        break;
      }
    }
    return frames;
  }
}

/** What came of reading for the sentinel. */
export type SentinelRead =
  | { readonly kind: "ready"; readonly rest: Buffer; readonly preamble: string }
  | { readonly kind: "waiting" }
  | {
      readonly kind: "refused";
      readonly line: string;
      readonly preamble: string;
    };

/**
 * Reads the first lines for the sentinel, or what was said instead. What a login script prints
 * to stdout before it is stepped over and kept for the Details (bounded: a stream of noise with
 * no sentinel in it is a refusal); the relay's own refusal line is one too, with its why.
 */
export class SentinelReader {
  #buffer = Buffer.alloc(0);
  #done = false;
  /** What was printed before the sentinel, a line each, for the Details. */
  preamble = "";

  get done(): boolean {
    return this.#done;
  }

  feed(chunk: Buffer): SentinelRead {
    if (this.#done) return { kind: "ready", rest: chunk, preamble: "" };
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    for (;;) {
      const cut = this.#buffer.indexOf(0x0a);
      if (cut === -1) {
        if (this.#buffer.length + this.preamble.length > MAX_PREAMBLE) {
          this.#done = true;
          return {
            kind: "refused",
            line: "",
            preamble: `${this.preamble}(no sentinel within ${MAX_PREAMBLE} bytes)\n`,
          };
        }
        return { kind: "waiting" };
      }
      const line = this.#buffer
        .subarray(0, cut)
        .toString("utf8")
        .replace(/\r$/, "");
      const rest = this.#buffer.subarray(cut + 1);
      if (line === SENTINEL.trim()) {
        this.#done = true;
        return { kind: "ready", rest, preamble: this.preamble };
      }
      if (line.startsWith(SENTINEL_REFUSED)) {
        this.#done = true;
        return {
          kind: "refused",
          line: line.slice(SENTINEL_REFUSED.length).trim(),
          preamble: this.preamble,
        };
      }
      this.preamble = `${this.preamble}${line}\n`;
      this.#buffer = rest;
      if (this.preamble.length > MAX_PREAMBLE) {
        this.#done = true;
        return {
          kind: "refused",
          line: "",
          preamble: `${this.preamble}(no sentinel within ${MAX_PREAMBLE} bytes)\n`,
        };
      }
    }
  }
}

/** Reads newline-delimited text: the framing MCP uses between a CLI and its server. */
export class LineReader {
  #buffer = "";
  #decoder = new StringDecoder("utf8");
  constructor(private readonly onLine: (line: string) => void) {}
  write(chunk: Buffer): void {
    this.#buffer += this.#decoder.write(chunk);
    for (;;) {
      const cut = this.#buffer.indexOf("\n");
      if (cut === -1) break;
      const line = this.#buffer.slice(0, cut).replace(/\r$/, "");
      this.#buffer = this.#buffer.slice(cut + 1);
      if (line.trim() !== "") this.onLine(line);
    }
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
