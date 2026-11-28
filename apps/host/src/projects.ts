/*
 * Projects: a directory on the machine, known by name. A conversation lives in one, and an agent's
 * sessions run in it (their working directory is the project's path).
 *
 * Every agent also gets a directory of its own, which is a project too (`agent_home`): a chat with
 * it alone lives there.
 */
import type { ProjectView } from "@eta/client-contracts";
import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import type { Row, Store } from "./store";
import { newId } from "./store";
import { Refusal } from "./wire";

export interface ProjectRecord {
  id: string;
  machineId: string;
  path: string;
  name: string;
  kind: "project" | "agent_home";
  ownerAgentId: string | null;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

const COLUMNS =
  "id, machine_id, path, name, kind, owner_agent_id, archived, created_at, updated_at";

/** The most files `files` lists, whatever was asked for. */
const MAX_FILES = 5000;
/** A walk stops here, in entries looked at, so a huge tree cannot hold the host. */
const MAX_LOOKED = 40_000;

/** Never walked into for a file list: what a project holds without being it. */
const SKIPPED = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  ".cache",
  ".next",
  ".nuxt",
  ".turbo",
  ".nsh",
  ".eta",
  ".setsuna",
  "__pycache__",
  ".venv",
  "venv",
  ".idea",
]);

function recordOf(row: Row): ProjectRecord {
  return {
    id: row.id as string,
    machineId: row.machine_id as string,
    path: row.path as string,
    name: row.name as string,
    kind: row.kind as ProjectRecord["kind"],
    ownerAgentId: (row.owner_agent_id as string | null) ?? null,
    archived: Number(row.archived) === 1,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

/** The path as a person reads it: short under the home, itself elsewhere. */
export function displayPath(path: string, home: string): string {
  const under = relative(home, path);
  if (under === "") return "~";
  // Outside the home (or on another drive) there is nothing to shorten.
  const outside =
    under === ".." || under.startsWith(`..${sep}`) || isAbsolute(under);
  return outside ? path : `~/${under}`;
}

export class Projects {
  readonly #store: Store;
  readonly #home: string;
  readonly #now: () => number;

  constructor(
    store: Store,
    options: { home?: string; now?: () => number } = {},
  ) {
    this.#store = store;
    this.#home = options.home ?? homedir();
    this.#now = options.now ?? Date.now;
  }

  get(id: string): ProjectRecord | undefined {
    const row = this.#store.get<Row>(
      `SELECT ${COLUMNS} FROM project WHERE id = ?`,
      id,
    );
    return row === undefined ? undefined : recordOf(row);
  }

  /** A project's directory: a refusal names what was asked for. */
  require(id: string): ProjectRecord {
    const record = this.get(id);
    if (record === undefined)
      throw new Refusal("unknown_project", `no project is ${id}`, { id });
    return record;
  }

  list(): ProjectRecord[] {
    return this.#store
      .all<Row>(`SELECT ${COLUMNS} FROM project ORDER BY created_at`)
      .map(recordOf);
  }

  /** The project at a path on a machine, when there is one. */
  at(machineId: string, path: string): ProjectRecord | undefined {
    const row = this.#store.get<Row>(
      `SELECT ${COLUMNS} FROM project WHERE machine_id = ? AND path = ?`,
      machineId,
      path,
    );
    return row === undefined ? undefined : recordOf(row);
  }

  /** The directory that is an agent's own. */
  homeOf(agentId: string): ProjectRecord | undefined {
    const row = this.#store.get<Row>(
      `SELECT ${COLUMNS} FROM project WHERE owner_agent_id = ? AND kind = 'agent_home'`,
      agentId,
    );
    return row === undefined ? undefined : recordOf(row);
  }

  /**
   * The project at a path, made if the machine has none there. `existed` says which: the one that
   * was there is returned, with the name it already had.
   */
  ensure(input: { machineId: string; path: string; name: string }): {
    record: ProjectRecord;
    existed: boolean;
  } {
    const existing = this.at(input.machineId, input.path);
    if (existing !== undefined) return { record: existing, existed: true };
    const record: ProjectRecord = {
      id: newId(),
      machineId: input.machineId,
      path: input.path,
      name: input.name,
      kind: "project",
      ownerAgentId: null,
      archived: false,
      createdAt: this.#now(),
      updatedAt: this.#now(),
    };
    this.#insert(record);
    return { record, existed: false };
  }

  /** An agent's own directory as a project; the agent is its owner. */
  home(input: {
    agentId: string;
    path: string;
    name: string;
    machineId: string;
  }): ProjectRecord {
    const record: ProjectRecord = {
      id: newId(),
      machineId: input.machineId,
      path: input.path,
      name: input.name,
      kind: "agent_home",
      ownerAgentId: input.agentId,
      archived: false,
      createdAt: this.#now(),
      updatedAt: this.#now(),
    };
    this.#insert(record);
    return record;
  }

  /** Give a project a name, or put it away (bring it back). */
  update(
    id: string,
    change: { name?: string; archived?: boolean },
  ): ProjectRecord {
    const current = this.require(id);
    const name = change.name?.trim();
    if (change.name !== undefined && name === "")
      throw new Refusal("name_required", "a project needs a name");
    if (name === undefined && change.archived === undefined) return current;
    this.#store.run(
      "UPDATE project SET name = ?, archived = ?, updated_at = ? WHERE id = ?",
      name ?? current.name,
      (change.archived ?? current.archived) ? 1 : 0,
      this.#now(),
      id,
    );
    return this.require(id);
  }

  #insert(record: ProjectRecord): void {
    this.#store.run(
      "INSERT INTO project (id, machine_id, path, name, kind, owner_agent_id, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      record.id,
      record.machineId,
      record.path,
      record.name,
      record.kind,
      record.ownerAgentId,
      record.archived ? 1 : 0,
      record.createdAt,
      record.updatedAt,
    );
  }

  view(record: ProjectRecord): ProjectView {
    return {
      id: record.id,
      machineId: record.machineId,
      path: record.path,
      display: displayPath(record.path, this.#home),
      name: record.name,
      kind: record.kind,
      ownerAgentId: record.ownerAgentId,
      archived: record.archived,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  /**
   * The project's files, relative to its directory, shallow ones first. A walk of the directory,
   * not of what git tracks, so it is the same for a project that keeps no repository; the
   * directories a project holds without being it are left out.
   */
  files(
    record: ProjectRecord,
    limit?: number,
  ): { files: string[]; truncated: boolean } {
    const max = Math.min(Math.max(limit ?? 2000, 1), MAX_FILES);
    const files: string[] = [];
    const separator = sep === "/" ? "/" : "\\";
    let level: string[] = [""];
    let looked = 0;
    let truncated = false;
    while (level.length > 0 && !truncated) {
      const found: string[] = [];
      for (const directory of level) {
        let entries;
        try {
          entries = readdirSync(join(record.path, directory), {
            withFileTypes: true,
          });
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (SKIPPED.has(entry.name)) continue;
          found.push(
            directory === "" ? entry.name : directory + separator + entry.name,
          );
        }
      }
      found.sort();
      const deeper: string[] = [];
      for (const path of found) {
        if (++looked > MAX_LOOKED) {
          truncated = true;
          break;
        }
        let directory: boolean;
        try {
          directory = statSync(join(record.path, path)).isDirectory();
        } catch {
          continue;
        }
        if (directory) deeper.push(path);
        else files.push(path);
        // One past the cap says there is more without walking the rest.
        if (files.length > max) {
          truncated = true;
          break;
        }
      }
      level = deeper;
    }
    return { files: files.slice(0, max), truncated };
  }
}
