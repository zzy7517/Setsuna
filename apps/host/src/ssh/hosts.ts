/*
 * SSH hosts: a computer reached with the system `ssh`, registered here so its folders can be
 * walked and added as projects. The adding follows orca (stablyai/orca, MIT, at the commit in
 * `scripts/vendor/ORCA_COMMIT`; its notice is kept whole in `scripts/vendor/orca-LICENSE`):
 * a host is a record and nothing more (its `ssh-target-crud-handlers.ts`), imported from
 * `~/.ssh/config` by its concrete aliases, tested by connecting once (`ssh:testConnection`),
 * browsed with one `sh -c` over the directory (`ssh-remote-directory-browse.ts`), and forgotten
 * without a file being touched, its projects remembered and claimed back when the same host is
 * added again (`ssh-target-readoption.ts`). What orca puts on the computer it connects to, a
 * server of its own, is not here: a host is reached with `ssh` alone.
 *
 * A host is a machine too (`machine`, kind `ssh`): a project is a machine and a path. Each
 * command is one `ssh` child process (`run.ts`), the script passed through `sh -c` with every
 * path quoted (`shellQuote`); what the script prints is read after a fence, so a login banner
 * is not mistaken for an answer.
 */
import type {
  PlaceCapabilities,
  PlaceEntry,
  PlaceListing,
  PlaceResolved,
  SshConfigHostResolved,
  SshConfigHostView,
  SshFailure,
  SshHostView,
} from "@eta/client-contracts";
import { PathRules } from "@eta/places";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { Wire } from "../pipe/wire-service";
import type { Projects } from "../projects";
import type { Row, Store } from "../store";
import { newId } from "../store";
import { Args, op, publish, Refusal } from "../wire";
import {
  configWorld,
  loadSshConfig,
  normalizeSshConfigAlias,
  parseSshGOutput,
  type SshConfigHost,
} from "./config";
import { SshRefused, UNREADABLE } from "./failure";
import {
  CONFIG_MS,
  configArgs,
  CONNECTION_FAILED,
  failureOfRun,
  remoteCommand,
  type SshOptions,
  type SshRoute,
  type SshRun,
  type SshRunError,
  RUN_MS,
  runSsh,
  shellQuote,
  sshArgs,
} from "./run";
import { DEFAULT_PORT, hostOf, isValidPort, parseSshHostInput } from "./target";

/** A host as it is kept. Nothing here is a secret: the identity file is a path. */
export interface SshHostRecord {
  id: string;
  machineId: string;
  /** What the list calls it; empty is `user@host`, else the host. */
  label: string;
  /** What ssh is given: a host name, or an alias of the user's ssh config. */
  host: string;
  port: number;
  username: string;
  identityFile: string;
  proxyCommand: string;
  jumpHost: string;
  configHost: string | null;
  source: "manual" | "ssh-config";
  createdAt: number;
  updatedAt: number;
  lastTest: SshHostView["lastTest"];
  removedAt: number | null;
}

/** What a host said of itself, once connected. */
export interface RemoteFacts {
  home: string;
  /** `uname -s`, lower-cased: `linux`, `darwin`, ... */
  os: string;
  git: boolean;
}

export type SshHostsOptions = SshOptions & {
  /** Where `~/.ssh/config` is read: the user's `~/.ssh` unless a test says another. */
  configDir?: string | undefined;
  now?: (() => number) | undefined;
};

/** The most a name may be long. */
const MAX_LABEL = 200;
/** The most a directory may list, as `@eta/places` lists of this machine. */
const MAX_LISTED = 1000;
/** What a script prints first: an answer comes after it, a banner before it. */
const FENCE = "@@setsuna@@";

const COLUMNS =
  "id, machine_id, label, host, port, username, identity_file, proxy_command, jump_host, config_host, source, created_at, updated_at, last_test_at, last_test_ok, last_test_kind, last_test_text, last_test_next, removed_at";

/** How a host is reached, as a call or the record says of it; empty is not said. */
interface Fields {
  host: string;
  port: number;
  username: string;
  identityFile: string;
  proxyCommand: string;
  jumpHost: string;
}

export class SshHosts {
  readonly #store: Store;
  readonly #wire: Wire;
  readonly #options: SshHostsOptions;
  readonly #warn: (message: string) => void;
  readonly #now: () => number;
  /** Where the control sockets go, under the data directory. */
  readonly #socketDir: string;
  /** What each host said of itself, by record, for as long as the record is as it was. */
  readonly #facts = new Map<string, Promise<RemoteFacts>>();

  constructor(
    store: Store,
    options: {
      wire: Wire;
      dataDir: string;
      warn: (message: string) => void;
    } & SshHostsOptions,
  ) {
    this.#store = store;
    this.#wire = options.wire;
    this.#options = options;
    this.#warn = options.warn;
    this.#now = options.now ?? Date.now;
    this.#socketDir = join(options.dataDir, "ssh");
    try {
      // The directory is the user's alone: a socket in it is a way into a session of theirs.
      mkdirSync(this.#socketDir, { recursive: true, mode: 0o700 });
    } catch {
      // Left as it is: without the directory no connection is shared.
    }
  }

  /* ---------------------------------------------------------------- records */

  /** The hosts that are not forgotten, the oldest first. */
  list(): SshHostRecord[] {
    return this.#store
      .all<Row>(
        `SELECT ${COLUMNS} FROM ssh_host WHERE removed_at IS NULL ORDER BY created_at`,
      )
      .map(recordOf);
  }

  get(id: string): SshHostRecord | undefined {
    const row = this.#store.get<Row>(
      `SELECT ${COLUMNS} FROM ssh_host WHERE id = ? AND removed_at IS NULL`,
      id,
    );
    return row === undefined ? undefined : recordOf(row);
  }

  require(id: string): SshHostRecord {
    const record = this.get(id);
    if (record === undefined)
      throw new Refusal("unknown_host", `no SSH host is ${id}`, { hostId: id });
    return record;
  }

  /** The host a machine is: `machineId` names one wherever places and projects do. */
  byMachine(machineId: string): SshHostRecord | undefined {
    const row = this.#store.get<Row>(
      `SELECT ${COLUMNS} FROM ssh_host WHERE machine_id = ? AND removed_at IS NULL`,
      machineId,
    );
    return row === undefined ? undefined : recordOf(row);
  }

  /** The host a machine is; `unknown_machine` when it is not one of these. */
  requireMachine(machineId: string): SshHostRecord {
    const record = this.byMachine(machineId);
    if (record === undefined)
      throw new Refusal(
        "unknown_machine",
        `no SSH host is the machine ${machineId}`,
        {
          machineId,
        },
      );
    return record;
  }

  view(record: SshHostRecord): SshHostView {
    const machine = this.#store.get<Row>(
      "SELECT home, os FROM machine WHERE id = ?",
      record.machineId,
    );
    return {
      id: record.id,
      machineId: record.machineId,
      name: nameOf(record),
      host: record.host,
      port: record.port,
      username: record.username,
      identityFile: record.identityFile,
      proxyCommand: record.proxyCommand,
      jumpHost: record.jumpHost,
      configHost: record.configHost,
      source: record.source,
      home: (machine?.home as string | null | undefined) ?? null,
      os: (machine?.os as string | null | undefined) ?? null,
      lastTest: record.lastTest,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  views(): SshHostView[] {
    return this.list().map((one) => this.view(one));
  }

  /** How a host is reached, as `run.ts` gives it to ssh. */
  routeOf(record: SshHostRecord): SshRoute {
    return {
      host: record.host,
      port: record.port,
      username: record.username,
      identityFile: record.identityFile,
      proxyCommand: record.proxyCommand,
      jumpHost: record.jumpHost,
    };
  }

  /**
   * Add a host, as a form or the config describes one. The same computer, port and user as a
   * host there is already is that host (`existed`); one that was forgotten is brought back as
   * it is described now, with what were its projects. Nothing is connected to.
   */
  add(input: {
    label?: string | undefined;
    host: string;
    port?: number | undefined;
    username?: string | undefined;
    identityFile?: string | undefined;
    proxyCommand?: string | undefined;
    jumpHost?: string | undefined;
    /** An import from the config names the alias as the config spells it. */
    configHost?: string | undefined;
  }): { record: SshHostRecord; existed: boolean } {
    const fields = this.#described(input, input.configHost === undefined);
    const source = input.configHost === undefined ? "manual" : "ssh-config";
    const configHost =
      input.configHost ??
      (this.#aliasIsKnown(fields.host) ? fields.host : null);
    const now = this.#now();
    const existing = this.#endpoint(fields, false);
    if (existing !== undefined) return { record: existing, existed: true };
    const forgotten = this.#endpoint(fields, true);
    const label = (input.label ?? "").trim().slice(0, MAX_LABEL);
    if (forgotten !== undefined) {
      // Brought back as it is now: the machine row stays, so what was its projects is its own.
      this.#store.run(
        "UPDATE ssh_host SET label = ?, host = ?, port = ?, username = ?, identity_file = ?, proxy_command = ?, jump_host = ?, config_host = ?, source = ?, updated_at = ?, last_test_at = NULL, last_test_ok = NULL, last_test_kind = NULL, last_test_text = NULL, last_test_next = NULL, removed_at = NULL WHERE id = ?",
        label,
        fields.host,
        fields.port,
        fields.username,
        fields.identityFile,
        fields.proxyCommand,
        fields.jumpHost,
        configHost,
        source,
        now,
        forgotten.id,
      );
      const record = this.require(forgotten.id);
      this.#nameMachine(record);
      return { record, existed: false };
    }
    const machineId = newId();
    const record: SshHostRecord = {
      id: newId(),
      machineId,
      label,
      ...fields,
      configHost,
      source,
      createdAt: now,
      updatedAt: now,
      lastTest: null,
      removedAt: null,
    };
    this.#store.transaction(() => {
      this.#store.run(
        "INSERT INTO machine (id, kind, name, status, fingerprint, home, os, max_active_runs, created_at, last_seen_at) VALUES (?, 'ssh', ?, 'offline', NULL, NULL, NULL, 1, ?, NULL)",
        machineId,
        nameOf(record),
        now,
      );
      this.#store.run(
        "INSERT INTO ssh_host (id, machine_id, label, host, port, username, identity_file, proxy_command, jump_host, config_host, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        record.id,
        machineId,
        record.label,
        record.host,
        record.port,
        record.username,
        record.identityFile,
        record.proxyCommand,
        record.jumpHost,
        record.configHost,
        record.source,
        now,
        now,
      );
    });
    return { record, existed: false };
  }

  /**
   * Change a host. A field left out stays, and an empty one clears (the port only by another
   * number). When how it is reached changes, what the last connection said no longer holds
   * and is dropped, and a host that came from the config becomes one described by hand: what
   * the record says is then what is passed to ssh.
   */
  update(
    id: string,
    change: {
      label?: string | undefined;
      host?: string | undefined;
      port?: number | null | undefined;
      username?: string | null | undefined;
      identityFile?: string | null | undefined;
      proxyCommand?: string | null | undefined;
      jumpHost?: string | null | undefined;
    },
  ): SshHostRecord {
    const current = this.require(id);
    // The host as typed may carry a user and a port (`user@host:2222`); they fill what the
    // change did not name, else what is there stays.
    const parsed =
      change.host === undefined ? null : parseSshHostInput(change.host);
    const username =
      change.username !== undefined
        ? change.username === null
          ? ""
          : change.username
        : (parsed?.username ?? current.username);
    const fields = this.#described(
      {
        host: change.host ?? current.host,
        ...(change.port !== undefined && change.port !== null
          ? { port: change.port }
          : parsed?.port !== undefined
            ? { port: parsed.port }
            : { port: current.port }),
        username,
        identityFile:
          change.identityFile === undefined
            ? current.identityFile
            : (change.identityFile ?? ""),
        ...(change.proxyCommand === undefined
          ? { proxyCommand: current.proxyCommand }
          : { proxyCommand: change.proxyCommand ?? "" }),
        ...(change.jumpHost === undefined
          ? { jumpHost: current.jumpHost }
          : { jumpHost: change.jumpHost ?? "" }),
      },
      change.identityFile !== undefined,
    );
    const label =
      change.label === undefined
        ? current.label
        : change.label.trim().slice(0, MAX_LABEL);
    const moved = !sameRoute(this.routeOf(current), fields);
    const other = this.#endpoint(fields, false);
    if (other !== undefined && other.id !== id)
      throw new Refusal(
        "host_exists",
        "another SSH host reaches that computer, port and user already",
        { hostId: other.id },
      );
    const configHost = moved
      ? this.#aliasIsKnown(fields.host)
        ? fields.host
        : null
      : current.configHost;
    const source =
      moved && current.source === "ssh-config" ? "manual" : current.source;
    const changed =
      moved || !sameFields(fields, current) || label !== current.label;
    this.#store.run(
      `UPDATE ssh_host SET label = ?, host = ?, port = ?, username = ?, identity_file = ?, proxy_command = ?, jump_host = ?, config_host = ?, source = ?, updated_at = ?${moved ? ", last_test_at = NULL, last_test_ok = NULL, last_test_kind = NULL, last_test_text = NULL, last_test_next = NULL" : ""} WHERE id = ?`,
      label,
      fields.host,
      fields.port,
      fields.username,
      fields.identityFile,
      fields.proxyCommand,
      fields.jumpHost,
      configHost,
      source,
      changed ? this.#now() : current.updatedAt,
      id,
    );
    if (moved) {
      this.#facts.delete(id);
      // Another computer, or another way to it: what it said of itself is not known.
      this.#store.run(
        "UPDATE machine SET home = NULL, os = NULL WHERE id = ?",
        current.machineId,
      );
    }
    const record = this.require(id);
    this.#nameMachine(record);
    return record;
  }

  /** Forget a host: nothing on the computer is touched, and its projects stay recorded. */
  remove(id: string): { hostId: string; machineId: string; projects: number } {
    const record = this.require(id);
    const projects =
      this.#store.value<number>(
        "SELECT COUNT(*) FROM project WHERE machine_id = ? AND archived = 0",
        record.machineId,
      ) ?? 0;
    const now = this.#now();
    this.#store.run(
      "UPDATE ssh_host SET removed_at = ?, updated_at = ? WHERE id = ?",
      now,
      now,
      id,
    );
    this.#facts.delete(id);
    return { hostId: id, machineId: record.machineId, projects };
  }

  /**
   * Connect once, with the shortest of commands, and keep what came of it. What the host says
   * of itself on the way (its home, its system, whether it has git) is kept too.
   */
  async test(id: string): Promise<SshHostRecord> {
    const record = this.require(id);
    const at = this.#now();
    let failure: SshFailure | null = null;
    try {
      await this.facts(record);
    } catch (error) {
      if (!(error instanceof SshRefused)) throw error;
      failure = error.failure;
    }
    this.#store.run(
      `UPDATE ssh_host SET last_test_at = ?, last_test_ok = ?, ${failure === null ? "last_test_kind = NULL, last_test_text = NULL, last_test_next = NULL" : "last_test_kind = ?, last_test_text = ?, last_test_next = ?"}, updated_at = ? WHERE id = ?`,
      at,
      failure === null ? 1 : 0,
      ...(failure === null ? [] : [failure.kind, failure.text, failure.next]),
      at,
      id,
    );
    return this.require(id);
  }

  /* ---------------------------------------------------------------- ~/.ssh/config */

  #configPath(): string {
    return join(this.#options.configDir ?? join(homedir(), ".ssh"), "config");
  }

  #world() {
    // The home the tokens of a config expand to: the one `~/.ssh` is under.
    const dir = this.#options.configDir ?? join(homedir(), ".ssh");
    return configWorld(join(dir, ".."));
  }

  #config(): SshConfigHost[] {
    return loadSshConfig(this.#configPath(), this.#world());
  }

  /** The config's concrete aliases, with what their own blocks say of them, and which are added already. */
  configHosts(): { hosts: SshConfigHostView[]; configPath: string | null } {
    const path = this.#configPath();
    const added = new Set(
      this.list().map((one) => normalizeSshConfigAlias(one.host)),
    );
    const seen = new Set<string>();
    const hosts: SshConfigHostView[] = [];
    for (const entry of this.#config()) {
      const key = normalizeSshConfigAlias(entry.host);
      if (seen.has(key)) continue;
      seen.add(key);
      hosts.push({
        alias: entry.host,
        hostname: entry.hostname || entry.host,
        port: entry.port ?? DEFAULT_PORT,
        username: entry.user ?? "",
        ...(entry.identityFile === undefined
          ? {}
          : { identityFile: entry.identityFile }),
        ...(entry.proxyCommand === undefined
          ? {}
          : { proxyCommand: entry.proxyCommand }),
        ...(entry.proxyJump === undefined ? {} : { jumpHost: entry.proxyJump }),
        alreadyAdded: added.has(key),
      });
    }
    return { hosts, configPath: existsSync(path) ? path : null };
  }

  /** An alias as `ssh -G` resolves it: everything effective, Includes and `Match` included. */
  async resolveConfigHost(raw: string): Promise<SshConfigHostResolved> {
    const entry = this.#configEntry(raw);
    const run = await runSsh(
      this.#program(),
      configArgs(entry.host, this.#options),
      CONFIG_MS,
    ).catch((error: unknown) => {
      throw error instanceof SshRefused
        ? error
        : new SshRefused(failureOfRun(error as SshRunError));
    });
    const resolved =
      run.code === 0 ? parseSshGOutput(run.stdout, this.#world()) : undefined;
    if (resolved === undefined || resolved.hostname === "")
      throw new Refusal(
        "config_unresolved",
        "ssh could not read its configuration for that alias",
      );
    return {
      alias: entry.host,
      hostname: resolved.hostname,
      port: isValidPort(resolved.port) ? resolved.port : DEFAULT_PORT,
      username: resolved.user,
      identityFiles: resolved.identityFiles,
      proxyCommand: resolved.proxyCommand,
      jumpHost: resolved.proxyJump,
    };
  }

  /** Add the hosts of these aliases as the config describes them; nothing is connected to. */
  importConfig(aliases: readonly string[]): {
    records: SshHostRecord[];
    added: number;
    existed: number;
  } {
    const records: SshHostRecord[] = [];
    let added = 0;
    let existed = 0;
    for (const alias of aliases) {
      const entry = this.#configEntry(alias);
      const result = this.add({
        host: entry.host,
        port: entry.port ?? DEFAULT_PORT,
        username: entry.user ?? "",
        identityFile: entry.identityFile ?? "",
        proxyCommand: entry.proxyCommand ?? "",
        jumpHost: entry.proxyJump ?? "",
        configHost: entry.host,
      });
      records.push(result.record);
      if (result.existed) existed += 1;
      else added += 1;
    }
    return { records, added, existed };
  }

  /** The config's entry for an alias, spelled as the config spells it; `unknown_alias` when there is none. */
  #configEntry(alias: string): SshConfigHost {
    const key = normalizeSshConfigAlias(alias);
    const entry = this.#config().find(
      (one) => normalizeSshConfigAlias(one.host) === key,
    );
    if (entry === undefined)
      throw new Refusal("unknown_alias", `~/.ssh/config has no host ${alias}`, {
        alias,
      });
    return entry;
  }

  #aliasIsKnown(host: string): boolean {
    const key = normalizeSshConfigAlias(host);
    return (
      key !== "" &&
      this.#config().some((one) => normalizeSshConfigAlias(one.host) === key)
    );
  }

  /* ---------------------------------------------------------------- on the host */

  /**
   * What the host said of itself, asked once for a record as it is: its home directory (where
   * `~` is), its system, and whether it has git.
   */
  facts(record: SshHostRecord): Promise<RemoteFacts> {
    const kept = this.#facts.get(record.id);
    if (kept !== undefined) return kept;
    const asked = this.#askFacts(record).catch((error: unknown) => {
      this.#facts.delete(record.id);
      throw error;
    });
    this.#facts.set(record.id, asked);
    return asked;
  }

  async #askFacts(record: SshHostRecord): Promise<RemoteFacts> {
    const script = [
      `printf '%s\\n' ${shellQuote(FENCE)}`,
      `printf 'home=%s\\n' "\${HOME:-$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6)}"`,
      `printf 'os=%s\\n' "$(uname -s 2>/dev/null)"`,
      "if command -v git >/dev/null 2>&1; then printf 'git=yes\\n'; else printf 'git=no\\n'; fi",
    ].join("\n");
    const run = await this.run(record, script);
    const lines = afterFence(run.stdout);
    const home = lines.find((line) => line.startsWith("home="))?.slice(5) ?? "";
    if (home === "") throw new SshRefused(UNREADABLE);
    const facts: RemoteFacts = {
      home,
      os: (
        lines.find((line) => line.startsWith("os="))?.slice(3) ?? ""
      ).toLowerCase(),
      git: lines.includes("git=yes"),
    };
    this.#store.run(
      "UPDATE machine SET home = ?, os = ?, last_seen_at = ? WHERE id = ?",
      facts.home,
      facts.os === "" ? null : facts.os,
      this.#now(),
      record.machineId,
    );
    return facts;
  }

  /** The path rules of a host: POSIX, and `~` is its home. */
  async rules(record: SshHostRecord): Promise<PathRules> {
    return new PathRules("posix", (await this.facts(record)).home);
  }

  /** What a machine can do with its places from here: walk them, and nothing else. */
  async capabilities(machineId: string): Promise<PlaceCapabilities> {
    const facts = await this.facts(this.requireMachine(machineId));
    return {
      flavor: "posix",
      home: facts.home,
      git: facts.git,
      gh: "missing",
      mkdir: false,
      cloneParent: { path: facts.home, display: "~" },
    };
  }

  /** A typed path by the host's rules, and what is there. */
  async resolve(machineId: string, raw: string): Promise<PlaceResolved> {
    const record = this.requireMachine(machineId);
    const rules = await this.rules(record);
    const resolved = rules.resolve(raw);
    if (!resolved.ok)
      throw new Refusal(
        resolved.failure.code,
        "that is not a path on the host",
      );
    const run = await this.run(
      record,
      [
        `printf '%s\\n' ${shellQuote(FENCE)}`,
        `p=${shellQuote(resolved.path)}`,
        'if [ -d "$p" ]; then printf "d\\n"; elif [ -e "$p" ] || [ -L "$p" ]; then printf "f\\n"; else printf "n\\n"; fi',
      ].join("\n"),
    );
    const there = afterFence(run.stdout)[0];
    return {
      path: resolved.path,
      display: rules.display(resolved.path),
      exists: there === "d" || there === "f",
      directory: there === "d",
    };
  }

  /**
   * One level of a directory on the host, its home when none is named: the directories only,
   * each said to hold a `.git` or not, as this machine's are (`@eta/places`). A name with a
   * newline in it is not listed as itself.
   */
  async listing(machineId: string, raw?: string): Promise<PlaceListing> {
    const record = this.requireMachine(machineId);
    const rules = await this.rules(record);
    const resolved = rules.resolve(raw ?? "~");
    if (!resolved.ok)
      throw new Refusal(
        resolved.failure.code,
        "that is not a path on the host",
      );
    const path = resolved.path;
    // The statuses are 3 nothing there, 4 not a directory, 5 not to be entered.
    const run = await this.command(
      record,
      [
        `d=${shellQuote(path)}`,
        'if [ ! -e "$d" ] && [ ! -L "$d" ]; then exit 3; fi',
        'if [ ! -d "$d" ]; then exit 4; fi',
        'cd "$d" 2>/dev/null || exit 5',
        "[ -r . ] || exit 5",
        `printf '%s\\n' ${shellQuote(FENCE)}`,
        "n=0",
        "ls -1A 2>/dev/null | while IFS= read -r f; do",
        '  n=$((n+1)); [ "$n" -gt 2001 ] && break',
        '  if [ -d "$f" ]; then',
        '    if [ -e "$f/.git" ]; then printf "dg %s\\n" "$f"; else printf "d %s\\n" "$f"; fi',
        "  fi",
        "done",
      ].join("\n"),
    );
    const lines = afterFence(run.stdout);
    const entries: PlaceEntry[] = [];
    for (const line of lines) {
      if (entries.length >= MAX_LISTED) break;
      // `d name`, or `dg name` for one that holds a `.git`.
      const git = line.startsWith("dg ");
      if (!git && !line.startsWith("d ")) continue;
      const name = line.slice(git ? 3 : 2);
      const at = rules.join(path, name);
      entries.push({
        path: at,
        display: rules.display(at),
        name,
        hidden: name.startsWith("."),
        git,
        projectId: null,
      });
    }
    entries.sort(byName);
    const parent = rules.parent(path);
    return {
      path,
      display: rules.display(path),
      parent:
        parent === null
          ? null
          : { path: parent, display: rules.display(parent) },
      crumbs: rules.crumbs(path),
      entries,
      truncated: lines.length > MAX_LISTED,
      drives: [],
    };
  }

  /**
   * A directory as a project's: the root of the work tree it is in when the host's git says
   * it is in one, else what the markers say, else the directory itself as a plain folder.
   */
  async probe(
    machineId: string,
    raw: string,
  ): Promise<{ root: string; repository: boolean }> {
    const record = this.requireMachine(machineId);
    const rules = await this.rules(record);
    const resolved = rules.resolve(raw);
    if (!resolved.ok)
      throw new Refusal(
        resolved.failure.code,
        "that is not a path on the host",
      );
    const run = await this.command(
      record,
      [
        `d=${shellQuote(resolved.path)}`,
        'if [ ! -e "$d" ] && [ ! -L "$d" ]; then exit 3; fi',
        'if [ ! -d "$d" ]; then exit 4; fi',
        'cd "$d" 2>/dev/null || exit 5',
        `printf '%s\\n' ${shellQuote(FENCE)}`,
        "unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE GIT_PREFIX",
        "export GIT_TERMINAL_PROMPT=0 GIT_OPTIONAL_LOCKS=0",
        'root="$d"; repo=no',
        "if command -v git >/dev/null 2>&1; then",
        '  if r=$(git rev-parse --show-toplevel 2>/dev/null); then root="$r"; repo=yes; fi',
        "fi",
        'if [ "$repo" = no ]; then',
        '  p="$d"',
        "  while :; do",
        '    if [ -e "$p/.git" ]; then root="$p"; repo=yes; break; fi',
        '    [ "$p" = "/" ] && break',
        '    p=$(dirname -- "$p")',
        "  done",
        "fi",
        `printf 'root=%s\\nrepo=%s\\n' "$root" "$repo"`,
      ].join("\n"),
    );
    const lines = afterFence(run.stdout);
    return {
      root:
        lines.find((line) => line.startsWith("root="))?.slice(5) ||
        resolved.path,
      repository: lines.includes("repo=yes"),
    };
  }

  /* ---------------------------------------------------------------- running */

  /**
   * Run a script on the host through `sh -c`. A connection that did not hold, or a sign-in
   * that was refused, is refused with the host's sentence and its next step (`SshRefused`,
   * `ssh_failed`); a command that ran and failed returns as it ended, for the caller to read.
   */
  async run(record: SshHostRecord, script: string): Promise<SshRun> {
    // A host that came from the config unchanged is dialed by its alias alone.
    const byAlias =
      record.source === "ssh-config" &&
      record.configHost !== null &&
      record.configHost === record.host;
    const args = [
      ...sshArgs(this.routeOf(record), {
        ...this.#options,
        socketDir: this.#socketDir,
        explicit: !byAlias,
      }),
      remoteCommand(script),
    ];
    try {
      const run = await runSsh(
        this.#program(),
        args,
        this.#options.runMs ?? RUN_MS,
      );
      if (run.code === CONNECTION_FAILED)
        throw this.#refused(failureOfRun(run), run.stderr);
      return run;
    } catch (error) {
      if (error instanceof SshRefused) throw error;
      if ((error as SshRunError).kind === undefined) throw error;
      throw this.#refused(failureOfRun(error as SshRunError), "");
    }
  }

  /** The same, with the statuses the scripts end in (3 nothing there, 4 not a directory, 5 not to be entered) said as the places say them. */
  async command(record: SshHostRecord, script: string): Promise<SshRun> {
    const run = await this.run(record, script);
    if (run.code === 3)
      throw new Refusal(
        "not_found",
        "there is nothing at that path on the host",
      );
    if (run.code === 4)
      throw new Refusal(
        "not_directory",
        "that path on the host is not a directory",
      );
    if (run.code === 5)
      throw new Refusal(
        "denied",
        "the host would not let that directory be read",
      );
    return run;
  }

  #program(): string {
    return this.#options.program ?? "ssh";
  }

  /** The refusal a page shows for a host that could not be reached, and the line the log keeps. */
  #refused(failure: SshFailure, stderr: string): SshRefused {
    this.#warn(
      `[ssh] connection failed (${failure.kind})${stderr.trim() === "" ? "" : `: ${lastLines(stderr)}`}`,
    );
    return new SshRefused(failure);
  }
  /* ---------------------------------------------------------------- the wire */

  /** Show the target and answer its actions. What it returns takes both away. */
  register(): () => void {
    const moved = (): void => {
      this.#wire.pushNow("sshHosts");
      this.#wire.pushNow("projects");
      this.#wire.push("places");
    };
    const offs = [
      publish(
        this.#wire,
        "sshHosts",
        { list: () => this.views() },
        { eager: true },
      ),
      op(this.#wire, "sshHosts", "add", (args) => {
        const { record, existed } = this.add({
          label: args.optionalString("name"),
          // Blank is refused as a host that is not there (`host_required`), not as a bad call.
          host: args.optionalString("host") ?? "",
          port: args.optionalInteger("port"),
          username: args.optionalString("username"),
          identityFile: args.optionalString("identityFile"),
          proxyCommand: args.optionalString("proxyCommand"),
          jumpHost: args.optionalString("jumpHost"),
        });
        moved();
        return { host: this.view(record), existed };
      }),
      op(this.#wire, "sshHosts", "update", (args) => {
        const record = this.update(args.string("hostId"), {
          label: args.optionalString("name"),
          host: args.optionalString("host"),
          port: args.nullableInteger("port"),
          username: args.nullableString("username"),
          identityFile: args.nullableString("identityFile"),
          proxyCommand: args.nullableString("proxyCommand"),
          jumpHost: args.nullableString("jumpHost"),
        });
        moved();
        return { host: this.view(record) };
      }),
      op(this.#wire, "sshHosts", "remove", (args) => {
        const removed = this.remove(args.string("hostId"));
        moved();
        return removed;
      }),
      op(this.#wire, "sshHosts", "test", async (args) => {
        const record = await this.test(args.string("hostId"));
        this.#wire.pushNow("sshHosts");
        return { host: this.view(record) };
      }),
      op(this.#wire, "sshHosts", "configHosts", () => this.configHosts()),
      op(this.#wire, "sshHosts", "resolveConfigHost", (args) =>
        this.resolveConfigHost(args.string("alias")),
      ),
      op(this.#wire, "sshHosts", "importConfig", (args) => {
        const { records, added, existed } = this.importConfig(
          args.strings("aliases"),
        );
        moved();
        return { hosts: records.map((one) => this.view(one)), added, existed };
      }),
    ];
    return () => {
      for (const off of offs) off();
    };
  }

  /* ---------------------------------------------------------------- fields */

  /** The host at an endpoint, the forgotten one when `forgotten` is asked for. */
  #endpoint(fields: Fields, forgotten: boolean): SshHostRecord | undefined {
    const row = this.#store.get<Row>(
      `SELECT ${COLUMNS} FROM ssh_host
       WHERE host = ? COLLATE NOCASE AND port = ? AND username = ? COLLATE NOCASE AND removed_at IS ${forgotten ? "NOT " : ""}NULL`,
      fields.host,
      fields.port,
      fields.username,
    );
    return row === undefined ? undefined : recordOf(row);
  }

  /**
   * What a call says of a host, read and checked: the host as it was typed (`host`,
   * `user@host`, `user@host:2222`, `ssh://...`), the port 1–65535 (a `user@` or a `:port` in
   * what was typed fills a field the call left empty), an identity file that is a path on this
   * machine and is there (looked for, never read), and the two advanced fields as they are.
   */
  #described(
    input: {
      host: string;
      port?: number | undefined;
      username?: string | undefined;
      identityFile?: string | undefined;
      proxyCommand?: string | undefined;
      jumpHost?: string | undefined;
    },
    /**
     * Whether the identity file is looked for: it is for a host described by hand and for one
     * an import from the config names. Not for a field a change leaves as it was, and not for
     * an import's (that host is dialed by its alias, and the path is shown only).
     */
    lookForIdentity = true,
  ): Fields {
    const parsed = parseSshHostInput(input.host);
    if (parsed === null)
      throw new Refusal("host_required", "an SSH host needs a host");
    if (parsed.invalidPort === true)
      throw new Refusal("port_invalid", "the port is a number from 1 to 65535");
    const host = hostOf(parsed.host);
    const port = input.port ?? parsed.port ?? DEFAULT_PORT;
    if (!isValidPort(port))
      throw new Refusal("port_invalid", "the port is a number from 1 to 65535");
    const username = (input.username ?? "").trim() || parsed.username || "";
    if (/\s/.test(username))
      throw new Refusal("host_invalid", "the user name has no space in it");
    const typedFile = (input.identityFile ?? "").trim();
    let identityFile = "";
    if (typedFile !== "") {
      const at = typedFile.replace(/^~(?=$|\/)/, homedir());
      if (!isAbsolute(at))
        throw new Refusal(
          "identity_invalid",
          "the identity file is an absolute path",
        );
      let there: boolean;
      try {
        // Looked for, never read: whether there is a file is all the host knows of a key.
        statSync(at);
        there = true;
      } catch {
        there = false;
      }
      if (!there && lookForIdentity)
        throw new Refusal("identity_missing", "there is no file at that path", {
          path: at,
        });
      identityFile = at;
    }
    const proxyCommand = (input.proxyCommand ?? "").trim();
    const jumpHost = (input.jumpHost ?? "").trim();
    if (/\s/.test(jumpHost))
      throw new Refusal("host_invalid", "the jump host has no space in it");
    return {
      host,
      port,
      username,
      identityFile,
      proxyCommand,
      jumpHost,
    };
  }

  #nameMachine(record: SshHostRecord): void {
    this.#store.run(
      "UPDATE machine SET name = ? WHERE id = ?",
      nameOf(record),
      record.machineId,
    );
  }
}

/* ---------------------------------------------------------------- reading */

function recordOf(row: Row): SshHostRecord {
  const tested = row.last_test_at;
  const ok = Number(row.last_test_ok) === 1;
  return {
    id: String(row.id),
    machineId: String(row.machine_id),
    label: (row.label as string | null) ?? "",
    host: String(row.host),
    port: Number(row.port),
    username: (row.username as string | null) ?? "",
    identityFile: (row.identity_file as string | null) ?? "",
    proxyCommand: (row.proxy_command as string | null) ?? "",
    jumpHost: (row.jump_host as string | null) ?? "",
    configHost: (row.config_host as string | null) ?? null,
    source: row.source === "ssh-config" ? "ssh-config" : "manual",
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    lastTest:
      tested === null || tested === undefined
        ? null
        : {
            at: Number(tested),
            ok,
            failure:
              ok || row.last_test_kind === null
                ? null
                : {
                    kind: String(row.last_test_kind) as SshFailure["kind"],
                    text: String(row.last_test_text ?? ""),
                    next: String(row.last_test_next ?? ""),
                  },
          },
    removedAt:
      row.removed_at === null || row.removed_at === undefined
        ? null
        : Number(row.removed_at),
  };
}

/** What a host is called: the name given, else `user@host`, else the host. */
function nameOf(record: SshHostRecord): string {
  return (
    record.label ||
    (record.username !== "" ? `${record.username}@${record.host}` : record.host)
  );
}

const sameRoute = (left: SshRoute, right: SshRoute): boolean =>
  left.host === right.host &&
  left.port === right.port &&
  left.username === right.username &&
  left.identityFile === right.identityFile &&
  left.proxyCommand === right.proxyCommand &&
  left.jumpHost === right.jumpHost;

const sameFields = (fields: Fields, record: SshHostRecord): boolean =>
  sameRoute(fields, {
    host: record.host,
    port: record.port,
    username: record.username,
    identityFile: record.identityFile,
    proxyCommand: record.proxyCommand,
    jumpHost: record.jumpHost,
  });

/** The lines after the fence: what the script said, a login banner left out. */
function afterFence(stdout: string): string[] {
  const lines = stdout.split("\n");
  const at = lines.indexOf(FENCE);
  return at === -1 ? [] : lines.slice(at + 1).filter((line) => line !== "");
}

/** Whatever the case, the order a person reads; the raw name settles a tie (as `@eta/places`). */
function byName(left: PlaceEntry, right: PlaceEntry): number {
  const a = left.name.toLowerCase();
  const b = right.name.toLowerCase();
  if (a !== b) return a < b ? -1 : 1;
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
}

/** The last few lines of what ssh said, for the log: never more than a screen's worth. */
function lastLines(text: string): string {
  return text
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(-3)
    .join(" | ")
    .slice(0, 300);
}
