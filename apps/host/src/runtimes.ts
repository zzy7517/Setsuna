/*
 * The runtimes an agent can run on, as the machine has them: what oar finds installed. A runtime
 * is the coding CLI itself (Claude Code, Codex, ...); this host has no agent loop of its own, so
 * every agent names one.
 *
 * Which runtimes are offered is the list eta's clients know how to draw (`AGENT_RUNTIMES` without
 * `eta`), kept to the ones this registry has. oar has more; a client that knows their names can
 * have them by widening the list. Cursor CLI is the one runtime this repository writes
 * (`apps/remote/src/cursor-cli.ts`); the host runs that same adapter.
 */
import {
  createRuntimeRegistry,
  defaultRuntimes,
  type Runtime,
} from "@botiverse/oar";
import { cursorRuntime } from "@setsuna/remote/cursor-cli";
import type { AgentRuntimeInfo } from "@eta/client-contracts";
import { AGENT_RUNTIMES } from "@eta/client-contracts";
import { messageOf } from "./store";

/**
 * What a runtime is called in a sentence when nothing gives it a name: a runtime of a test's, or one
 * another machine lists under an id no registry here knows. Not the id itself, which a person
 * reading a timeline would not know.
 */
export const RUNTIME_UNNAMED = "its runtime";

/** The runtime ids a client lifted from eta has a name and a logo for. */
export const OFFERED: readonly string[] = AGENT_RUNTIMES.filter(
  (id) => id !== "eta",
);

/**
 * oar's built-in runtimes, plus Cursor CLI. A registry refuses two runtimes with one id, so this
 * breaks the moment oar's default list gains a `cursor` of its own: the id here is Setsuna's.
 */
const defaultRegistry = createRuntimeRegistry([
  ...defaultRuntimes.list(),
  cursorRuntime,
]);

/**
 * The effort a runtime is asked for at a thinking level: the level itself where the model takes
 * it, `minimal` falling back to `low`. `off` is the runtime's `none` (or `off`) where the model
 * lists one; otherwise `off` (and a level the model lacks) asks for nothing, and the runtime runs
 * its own default. `efforts` is what the runtime lists for the model, or undefined when that is
 * not known, and then the level is passed on as asked.
 *
 * Ported from eta's `packages/eta-runtime-oar/src/models.ts` (MIT; see VENDORED.md).
 */
export function effortFor(
  level: string | null,
  efforts: readonly string[] | undefined,
): string | undefined {
  if (level === null) return undefined;
  if (level === "off")
    return ["none", "off"].find((word) => efforts?.includes(word) === true);
  if (efforts === undefined) return level;
  if (efforts.includes(level)) return level;
  if (level === "minimal" && efforts.includes("low")) return "low";
  return undefined;
}

/** How long an answer to `runtimes` stands before the machine is asked again. */
const STANDS_MS = 60_000;

interface Cached {
  at: number;
  infos: AgentRuntimeInfo[];
}

export class Runtimes {
  readonly #warn: (message: string) => void;
  #cached: Cached | undefined;

  /** A test hands in its own runtimes (a scripted one); by default it is oar's registry plus Cursor CLI. */
  constructor(
    private readonly registry: {
      get(id: string): Runtime | undefined;
      list(): readonly Runtime[];
    } = defaultRegistry,
    options: { warn?: (message: string) => void; now?: () => number } = {},
  ) {
    this.#warn = options.warn ?? (() => undefined);
    this.#now = options.now ?? Date.now;
  }

  readonly #now: () => number;

  /** The runtime with this id, when it is one this host offers. */
  get(id: string): Runtime | undefined {
    return OFFERED.includes(id) ? this.registry.get(id) : undefined;
  }

  /** Whether a runtime is one this host offers and oar's registry has. */
  has(id: string): boolean {
    return this.get(id) !== undefined;
  }

  /** What a runtime is called in a sentence ("Claude Code", "Codex"): by its brand, and a brand that only repeats the id is no name. */
  label(id: string): string {
    const name = this.get(id)?.brand?.name;
    return name === undefined || name === id ? RUNTIME_UNNAMED : name;
  }

  /**
   * The reasoning-effort levels a runtime's model takes, in the runtime's spelling; undefined when
   * they are not known (not listed, or the runtime could not say), so a level is passed on as asked.
   */
  async effortsFor(
    runtimeId: string,
    model: string | null,
  ): Promise<readonly string[] | undefined> {
    if (model === null) return undefined;
    const listed = (await this.infos())
      .find((info) => info.id === runtimeId)
      ?.models.find((entry) => entry.id === model);
    return listed === undefined || listed.effortsUnknown === true
      ? undefined
      : listed.efforts;
  }

  /** Every runtime offered, with whether it is installed and what models it has. */
  async infos(fresh = false): Promise<AgentRuntimeInfo[]> {
    if (
      !fresh &&
      this.#cached !== undefined &&
      this.#now() - this.#cached.at < STANDS_MS
    )
      return this.#cached.infos;
    const infos: AgentRuntimeInfo[] = [];
    for (const id of OFFERED) {
      const runtime = this.registry.get(id);
      infos.push(
        runtime === undefined
          ? missing(id, id)
          : await infoOf(runtime, this.#warn),
      );
    }
    this.#cached = { at: this.#now(), infos };
    return infos;
  }
}

export function missing(id: string, label: string): AgentRuntimeInfo {
  return {
    id: id as AgentRuntimeInfo["id"],
    label,
    status: "missing",
    models: [],
  };
}

export async function infoOf(
  runtime: Runtime,
  warn: (message: string) => void,
): Promise<AgentRuntimeInfo> {
  const id = runtime.id as AgentRuntimeInfo["id"];
  // What it is called: by its brand, and a runtime built without one (a test's) by what it is
  // registered as. One of another machine's (a thin one, `ssh/runtimes.ts`) is declared by that
  // machine's inventory, which asking for its installation brings: read after that.
  const label = (): string => runtime.brand?.name ?? id;
  let installation;
  try {
    installation = await runtime.installation?.();
  } catch (error) {
    const detail = messageOf(error);
    warn(`runtime ${id}: asking whether it is installed failed: ${detail}`);
    return { id, label: label(), status: "error", detail, models: [] };
  }
  if (installation === undefined)
    return {
      id,
      label: label(),
      status: "error",
      detail: "this runtime cannot be looked for",
      models: [],
    };
  if (installation.kind === "not_found")
    return { id, label: label(), status: "missing", models: [] };
  if (installation.kind !== "available")
    return {
      id,
      label: label(),
      status: "error",
      detail: installation.reason,
      models: [],
    };
  const info: AgentRuntimeInfo = {
    id,
    label: label(),
    status: "available",
    ...(installation.via === "executable" && installation.version !== undefined
      ? { version: installation.version }
      : {}),
    models: [],
  };
  if (runtime.listModels === undefined) return info;
  try {
    const listed = await runtime.listModels(installation);
    if (listed.kind === "ok") {
      info.models = listed.models.map((model) => ({
        id: model.id,
        name: model.displayName ?? model.id,
        default: model.default === true,
        efforts: [...(model.effortLevels ?? [])],
        ...(model.effortUnavailableReason === undefined
          ? {}
          : { effortsUnknown: true }),
      }));
    } else if (listed.kind === "unauthenticated") {
      info.status = "unauthenticated";
      if (listed.detail !== undefined) info.detail = listed.detail;
    } else {
      info.detail = listed.reason;
    }
  } catch (error) {
    const detail = messageOf(error);
    warn(`runtime ${id}: listing its models failed: ${detail}`);
    info.detail = detail;
  }
  return info;
}
