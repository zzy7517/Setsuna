/*
 * What the host's modules share about the wire: publishing a target's state, and reading a
 * call's arguments. Ported from eta's `apps/eta/src/wire.ts` (MIT; see VENDORED.md), without
 * cordis: there is no plugin loader here, a module is a function that registers and returns.
 */
import type { CallFrame } from "@eta/client-wire-proto";
import type { OpMeta } from "./pipe/types";
import type { Wire } from "./pipe/wire-service";
import { createHash } from "node:crypto";

/**
 * A target whose sections are plain reads of the database.
 *
 * A section's revision is the hash of what it reads, so it can never disagree with the data: a
 * write only has to say that the target moved (`wire.push`), and the pipe sends the sections
 * whose content really changed and nothing when none did. There is no version to bump and so
 * none to forget.
 */
export function publish(
  wire: Wire,
  target: string,
  sections: Record<string, () => unknown>,
  options: { eager?: boolean } = {},
): () => void {
  return wire.stateOf(target, {
    ...(options.eager === true ? { eager: true } : {}),
    project: () => {
      const values: Record<string, unknown> = {};
      const revisions: Record<string, string> = {};
      for (const [name, read] of Object.entries(sections)) {
        const value = read();
        values[name] = value;
        revisions[name] = revisionOf(value);
      }
      return { sections: values, revisions };
    },
  });
}

/** A cheap signature of a section's content: equal means the section did not change. */
export function revisionOf(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex")
    .slice(0, 16);
}

/**
 * A call's arguments, read with the complaints a client can act on. The wire carries untrusted
 * JSON, so nothing is assumed: a missing or mistyped field is an error naming the call and the
 * field.
 */
export class Args {
  readonly #values: Record<string, unknown>;
  readonly #call: string;

  constructor(call: CallFrame) {
    this.#call = `${call.target}.${call.action}`;
    const raw = call.args ?? {};
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      throw new Error(`${this.#call} takes an object`);
    this.#values = raw as Record<string, unknown>;
  }

  /** A string that is there and not blank. */
  string(key: string): string {
    const value = this.optionalString(key);
    if (value === undefined || value.trim() === "")
      throw new Error(`${this.#call} needs ${key}`);
    return value;
  }

  /** A string if one was sent; `undefined` when the field is absent. */
  optionalString(key: string): string | undefined {
    const value = this.#values[key];
    if (value === undefined) return undefined;
    if (typeof value !== "string")
      throw new TypeError(`${this.#call}: ${key} must be a string`);
    return value;
  }

  /** A string, or `null` to clear it, or `undefined` for "leave it". */
  nullableString(key: string): string | null | undefined {
    return this.#values[key] === null ? null : this.optionalString(key);
  }

  optionalBoolean(key: string): boolean | undefined {
    const value = this.#values[key];
    if (value === undefined) return undefined;
    if (typeof value !== "boolean")
      throw new TypeError(`${this.#call}: ${key} must be true or false`);
    return value;
  }

  /** An integer that is there. */
  integer(key: string): number {
    const value = this.optionalInteger(key);
    if (value === undefined) throw new TypeError(`${this.#call} needs ${key}`);
    return value;
  }

  optionalInteger(key: string): number | undefined {
    const value = this.#values[key];
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isInteger(value))
      throw new TypeError(`${this.#call}: ${key} must be an integer`);
    return value;
  }

  /** An integer, or `null` to clear it, or `undefined` for "leave it". */
  nullableInteger(key: string): number | null | undefined {
    return this.#values[key] === null ? null : this.optionalInteger(key);
  }

  /** A field as it came, for a handler that checks its shape itself. */
  raw(key: string): unknown {
    return this.#values[key];
  }

  /** A list of strings; absent is empty. */
  strings(key: string): string[] {
    const value = this.#values[key];
    if (value === undefined) return [];
    if (
      !Array.isArray(value) ||
      !value.every((item) => typeof item === "string")
    )
      throw new TypeError(`${this.#call}: ${key} must be a list of strings`);
    return value as string[];
  }
}

/**
 * Register an action whose whole answer is what `run` returns; what it throws is the call's
 * error (`Refusal` for one a client can act on).
 */
export function op(
  wire: Wire,
  target: string,
  action: string,
  run: (args: Args) => unknown | Promise<unknown>,
  meta: OpMeta = {},
): () => void {
  return wire.handle(
    target,
    action,
    async (call) => ({ result: await run(new Args(call)) }),
    meta,
  );
}

/** An error with a stable code, for a client that translates it (see `ErrorProblem`). */
export class Refusal extends Error {
  readonly problem: { code: string; params?: Record<string, string | number> };
  constructor(
    code: string,
    message: string,
    params?: Record<string, string | number>,
  ) {
    super(message);
    this.problem = { code, ...(params === undefined ? {} : { params }) };
  }
}
