/*
 * Asking git what a directory is, and making a repository where there was none.
 *
 * The rules are orca's (stablyai/orca, MIT, at the commit in `scripts/vendor/ORCA_COMMIT`; its
 * notice is kept whole in `scripts/vendor/orca-LICENSE`):
 *
 * - `inspect` is its `repo-detection.ts` (`inspectGitRepoForRegistration`, `probeGitRepo`,
 *   `mainRepoPathFromProbe`): a clean pair of answers says whether a directory is in a work tree;
 *   anything else is not sure, and the filesystem's own markers are read instead. The root of
 *   the work tree is git's own word for it, and a linked worktree is told by its git directory
 *   lying apart from the common one.
 * - The reading of the markers, "the markers" below, is a port of its `repo-git-marker-scan.ts`
 *   (in the same directory), function for function: `markerRoot` of `scanGitMarkerSync`,
 *   `markerAbove` of `scanGitMarkerAncestorsSync`, `insideDotGit` of `isInsideDotGitMarker`,
 *   `sameEntry` of `pathsReferToSameEntry`, `worktreeMarker` of `scanWorktreeMarkerSync`,
 *   `gitDirectoryNamed` of `parseGitdirFile` (with the payload and path helpers it calls, from
 *   orca's `shared/git/metadata`, written in), `isGitDirectory` of `hasValidGitDirectorySync`,
 *   `isCommonGitDirectory` of `hasValidCommonGitDirectorySync`, `isBareRepository` of
 *   `hasValidBareRepoMarkerSync`, `configValue` of `normalizeGitConfigValue`. Async where it is
 *   sync; the WSL paths its path helpers translate are left out.
 * - `compareKey` is its `normalizeRuntimePathForComparison`: a key to compare paths by, never a
 *   path to open. NFC, one kind of separator, no trailing slash; a Windows drive or UNC root
 *   folds case, a POSIX root stays as it is.
 * - `createRepository` is the git half of its `repos:create` (`repo-creation-handlers.ts`): `git
 *   init`, then an empty first commit, because a worktree needs a HEAD.
 *
 * Changed: git runs in a child process here, with a time limit on each question (the whole
 * process group is stopped when it runs out, as orca's `ownedPosixGroup` does), in an environment
 * of its own (orca's `nonInteractiveGitEnv`): nothing that would point it at another repository
 * (`GIT_DIR`, `GIT_WORK_TREE`, ...), and its words in English whatever the machine's language, so
 * what it says can be read. What orca has for WSL paths and for a Windows host routing to another
 * git is left out; and a machine whose git cannot be asked at all says so (`asked`), so a caller
 * can tell "not a repository" from "nobody knows yet". The markers are shown on their own too
 * (`markerRoot`, `markedRepository`), for a walk that asks of many directories whether each is a
 * repository and would have a git process for each (`nested.ts`).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { Refusal } from "./wire";

/** How long git has to answer a question about a directory. */
const ASK_MS = 15_000;

/* ---------------------------------------------------------------- running git */

/** What the host's environment says that is not for git: another repository, or a language. */
const NOT_FOR_GIT =
  /^(?:GIT_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|GIT_COMMON_DIR|GIT_OBJECT_DIRECTORY|GIT_ALTERNATE_OBJECT_DIRECTORIES|GIT_NAMESPACE|GIT_PREFIX|LANGUAGE|LANG|LC_.*)$/;

/**
 * Git's environment: the host's without the above, its words in English (orca's
 * `untranslatedGitOutputEnv`, as `C`, which every machine has), and no prompt of any kind
 * (orca's `gitCredentialPromptGuardEnv`): nothing here reaches a remote or a credential helper.
 */
function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env))
    if (!NOT_FOR_GIT.test(name)) env[name] = value;
  return {
    ...env,
    LC_ALL: "C",
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
    GIT_OPTIONAL_LOCKS: "0",
  };
}

/** Git failed: by its own exit code (a number), or before it could answer (`ENOENT`, `ETIMEDOUT`). */
export interface GitError extends Error {
  code: number | string;
  stderr: string;
}

/**
 * Git and whatever it started, stopped: the whole process group on POSIX, where it was started
 * on its own for this; git alone on Windows.
 */
function stop(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform !== "win32") {
    try {
      process.kill(-child.pid, "SIGKILL");
      return;
    } catch {
      // The group is gone already.
    }
  }
  child.kill("SIGKILL");
}

/**
 * Run git in `cwd`; its stdout when it answers 0, else a `GitError` with what it said. It has
 * `limit` milliseconds: what a question gets, unless a test gives less.
 */
export function runGit(
  git: string,
  args: string[],
  cwd: string,
  limit = ASK_MS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(git, args, {
      cwd,
      env: gitEnv(),
      stdio: ["ignore", "pipe", "pipe"],
      // On POSIX its own process group, so that a stop takes what it started too.
      detached: process.platform !== "win32",
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    let ended = false;
    const fail = (code: number | string, message: string): void => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      const error = new Error(message) as GitError;
      error.code = code;
      error.stderr = Buffer.concat(err).toString("utf8");
      reject(error);
    };
    const timer = setTimeout(() => {
      stop(child);
      fail("ETIMEDOUT", `git ${args[0] ?? ""} did not answer in ${limit} ms`);
    }, limit);
    child.on("error", (error: NodeJS.ErrnoException) =>
      fail(error.code ?? "ENOENT", error.message),
    );
    child.on("close", (code) => {
      if (ended) return;
      if (code === 0) {
        ended = true;
        clearTimeout(timer);
        resolve(Buffer.concat(out).toString("utf8"));
      } else
        fail(
          code ?? -1,
          `git ${args.join(" ")} in ${cwd} answered ${code ?? "nothing"}`,
        );
    });
  });
}

/** What git says of a directory. */
export interface Repository {
  /** It is inside a git work tree, or is a bare repository. */
  repository: boolean;
  /** The work tree's root directory (a bare repository's own); null outside a repository. */
  root: string | null;
  /** The main checkout's root, when the directory is a linked worktree of one; null otherwise. */
  mainCheckout: string | null;
  /** False when git could not be asked at all: there is none to run, or it did not answer in time. */
  asked: boolean;
}

/** What a directory is to git: the machine's git unless a test answers for it. */
export type Probe = (path: string) => Promise<Repository>;

/* ---------------------------------------------------------------- comparing paths */

/** A Windows drive or UNC root: the paths whose case folds. */
const windowsLike = (value: string): boolean =>
  /^[A-Za-z]:[\\/]/.test(value) ||
  value.startsWith("\\\\") ||
  value.startsWith("//");

const collapse = (value: string): string =>
  value.includes("//") ? value.replace(/\/+/g, "/") : value;

/** One kind of separator, a UNC root kept (`\\server\share`, `//server/share`). */
const separators = (value: string): string => {
  const normalized = collapse(
    value.includes("\\") ? value.replace(/\\/g, "/") : value,
  );
  return value.startsWith("\\\\") || value.startsWith("//")
    ? `//${normalized.replace(/^\/+/, "")}`
    : normalized;
};

/** Without a trailing slash; a root's own is kept (`/`, `C:\`). */
const noTrailing = (value: string): string =>
  !value.endsWith("/") || value === "/" || /^[A-Za-z]:\/$/.test(value)
    ? value
    : value.replace(/\/+$/, "");

/**
 * A key to compare paths by: orca's `normalizeRuntimePathForComparison` without its WSL aliases.
 * Comparison keys only, never real paths.
 */
export function compareKey(raw: string): string {
  const value = raw.normalize("NFC");
  const windows = windowsLike(value);
  const normalized = noTrailing(windows ? separators(value) : collapse(value));
  return windows ? normalized.toLowerCase() : normalized;
}

/** The path with its links followed; null when there is nothing there to follow. */
const realPath = async (path: string): Promise<string | null> => {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
};

/** Whether there is a directory at `path`. */
const isDirectory = async (path: string): Promise<boolean> =>
  (await stat(path).catch(() => undefined))?.isDirectory() === true;

/** The same, as a key to compare by; null when there is nothing there. */
export const realKey = async (path: string): Promise<string | null> => {
  const real = await realPath(path);
  return real === null ? null : compareKey(real);
};

/**
 * The keys a path is known by, to find the project at it however it is written: as given, and as
 * its links resolve (a parent that is a link); for a path that is not there yet, by its parent's
 * links (orca's `getSavedProjectPathKeys`).
 */
export async function pathKeys(path: string): Promise<string[]> {
  const target = await realPath(path);
  const parent = target === null ? await realPath(dirname(path)) : null;
  const real =
    target ?? (parent === null ? null : join(parent, basename(path)));
  return real === null
    ? [compareKey(path)]
    : [...new Set([compareKey(path), compareKey(real)])];
}

/**
 * Two paths are one entry (a link and what it points at), by what the filesystem says of them:
 * orca's `pathsReferToSameEntry`.
 */
function sameEntry(left: string, right: string): boolean {
  try {
    const a = statSync(left);
    const b = statSync(right);
    if (a.ino !== 0 && a.dev === b.dev && a.ino === b.ino) return true;
    return (
      compareKey(realpathSync.native(left)) ===
      compareKey(realpathSync.native(right))
    );
  } catch {
    return false;
  }
}

/** The lines git wrote, without the last newline. */
const lines = (out: string): string[] => out.replace(/\n$/, "").split("\n");

/** Git's root as this machine writes paths: on POSIX a backslash is a filename character, and git already reports `/`. */
const rootAs = (told: string): string =>
  sep === "\\" ? told.replace(/\//g, "\\") : told;

/* ---------------------------------------------------------------- asking */

/**
 * What a directory is to git: orca's `inspectGitRepoForRegistration`. A directory that is not
 * there, or is not a directory, is in no repository. Only a clean pair of answers from git is
 * sure; anything else, and the markers are read alone.
 */
export async function inspect(path: string, git = "git"): Promise<Repository> {
  const outside = (asked: boolean): Repository => ({
    repository: false,
    root: null,
    mainCheckout: null,
    asked,
  });
  if (!(await isDirectory(path))) return outside(true);
  let asked = true;
  /** Git's stdout, or undefined when it failed: by its own word (a code), or because it never ran. */
  const ask = async (
    args: string[],
    cwd = path,
  ): Promise<string | undefined> => {
    try {
      return await runGit(git, args, cwd);
    } catch (error) {
      // A code that is not a number is a process that did not start (there is no git) or one that
      // was killed (the time ran out). A number is git's own answer, and it is no.
      if (typeof (error as GitError).code !== "number") asked = false;
      return undefined;
    }
  };
  const first = await ask([
    "rev-parse",
    "--is-inside-work-tree",
    "--is-bare-repository",
  ]);
  const [inside, bare] = first === undefined ? [] : lines(first);
  const no = inside === "false" && bare === "false";
  if (no) return outside(asked);
  if (inside !== "true" && bare !== "true") {
    // Not sure: git could not be asked, or said something else. The markers say.
    const root = await markerRoot(path);
    return root === null
      ? outside(asked)
      : { repository: true, root, mainCheckout: null, asked };
  }
  // A bare repository has no work tree: its root is where its markers are, else the directory.
  if (inside !== "true")
    return {
      repository: true,
      root: (await markerRoot(path)) ?? path,
      mainCheckout: null,
      asked,
    };
  // Three lines, one each. A path with a newline in it makes them ambiguous, and the markers say.
  const place = await ask([
    "rev-parse",
    "--show-toplevel",
    "--git-dir",
    "--git-common-dir",
  ]);
  const named = place === undefined ? [] : lines(place);
  if (named.length !== 3 || named.some((line) => line === ""))
    return {
      repository: true,
      root: (await markerRoot(path)) ?? path,
      mainCheckout: null,
      asked,
    };
  const [toplevel, gitDir, commonDir] = named as [string, string, string];
  return {
    repository: true,
    root: rootAs(toplevel),
    mainCheckout: await mainCheckoutOf(path, gitDir, commonDir, ask),
    asked,
  };
}

/**
 * The main checkout of a linked worktree: orca's `mainRepoPathFromProbe` then its
 * `getGitRepoRoot`. The common directory is a `.git` that is not the worktree's own git
 * directory; the checkout is the directory that holds it, as git names that root.
 */
async function mainCheckoutOf(
  path: string,
  gitDir: string,
  commonDir: string,
  ask: (args: string[], cwd: string) => Promise<string | undefined>,
): Promise<string | null> {
  const common = await realPath(resolve(path, commonDir));
  if (common === null) return null;
  const own = await realPath(resolve(path, gitDir));
  if (own === common || basename(common) !== ".git") return null;
  const main = dirname(common);
  const told = await ask(["rev-parse", "--show-toplevel"], main);
  if (told !== undefined && told.trim() !== "") return rootAs(told.trim());
  return (await markerRoot(main)) ?? main;
}

/* ---------------------------------------------------------------- the markers */

type Marker = "absent" | "invalid" | { valid: string };

/**
 * Where the repository is by the filesystem's own account, for when git cannot say: the nearest
 * directory from `path` up that holds one (orca's `scanGitMarkerSync`). A path that is a link is
 * read both ways, as it is spelled and as it points; the spelling typed is kept when the two
 * agree, and the link's target decides when they do not.
 */
export async function markerRoot(path: string): Promise<string | null> {
  const target = await realPath(path);
  if (target === null || target === path) return found(await markerAbove(path));
  const typed = await markerAbove(path);
  const real = await markerAbove(target);
  return typeof typed === "object" &&
    typeof real === "object" &&
    sameEntry(typed.valid, real.valid)
    ? typed.valid
    : found(real);
}

const found = (marker: Marker): string | null =>
  typeof marker === "object" ? marker.valid : null;

/** From `path` up: a `.git` that is a repository's, or a directory that itself is one (bare). */
async function markerAbove(path: string): Promise<Marker> {
  for (const candidate of ancestors(path)) {
    // A `.git` that is above `path` only because `path` is inside it is not `path`'s repository.
    if (!insideDotGit(candidate, path)) {
      const worktree = await worktreeMarker(candidate);
      if (worktree !== "absent") return worktree;
    }
    if (isBareRepository(candidate)) return { valid: candidate };
  }
  return "absent";
}

function* ancestors(path: string): Generator<string> {
  let current = path;
  for (;;) {
    yield current;
    const up = dirname(current);
    if (up === current) return;
    current = up;
  }
}

/** Whether `path` is inside the `.git` of `root`. */
function insideDotGit(root: string, path: string): boolean {
  const rest = relative(root, path);
  if (rest === "" || rest.startsWith("..") || isAbsolute(rest)) return false;
  const first = rest.split(/[\\/]+/)[0];
  if (first === ".git") return true;
  if (first?.toLowerCase() !== ".git") return false;
  // A case-insensitive filesystem's `.GIT` is the same entry.
  return sameEntry(join(root, first), join(root, ".git"));
}

/** The `.git` of a work tree: a repository's directory, or a file naming one elsewhere. */
function worktreeMarker(worktree: string): Marker {
  const dotGit = join(worktree, ".git");
  let marker: ReturnType<typeof statSync>;
  try {
    marker = statSync(dotGit);
  } catch {
    return "absent";
  }
  if (marker.isDirectory())
    return isGitDirectory(dotGit) ? { valid: worktree } : "invalid";
  if (!marker.isFile()) return "invalid";
  let named: string | null;
  try {
    named = gitDirectoryNamed(worktree, readFileSync(dotGit, "utf8"));
  } catch {
    return "invalid";
  }
  return named !== null && isGitDirectory(named)
    ? { valid: worktree }
    : "invalid";
}

/**
 * The first line of a `.git` file, `gitdir: <path>`, as git's `read_gitfile_gently` reads it:
 * the padding around the path is taken off, and a relative path is from the work tree's root.
 */
function gitDirectoryNamed(base: string, content: string): string | null {
  const payload = /^gitdir:([^\n]*)/i.exec(content)?.[1];
  if (payload === undefined) return null;
  const value = payload.replace(/^[\t\v\f\r ]+|[\t\v\f\r ]+$/g, "");
  return value === "" ? null : resolve(base, value);
}

/** A git directory: the common one (HEAD, objects, refs), or a linked worktree's, which names its common one. */
function isGitDirectory(gitDir: string): boolean {
  if (isCommonGitDirectory(gitDir)) return true;
  try {
    if (
      !statSync(join(gitDir, "HEAD")).isFile() ||
      !statSync(join(gitDir, "commondir")).isFile()
    )
      return false;
    const named = readFileSync(join(gitDir, "commondir"), "utf8").trim();
    return named !== "" && isCommonGitDirectory(resolve(gitDir, named));
  } catch {
    return false;
  }
}

function isCommonGitDirectory(gitDir: string): boolean {
  try {
    return (
      statSync(join(gitDir, "HEAD")).isFile() &&
      statSync(join(gitDir, "objects")).isDirectory() &&
      statSync(join(gitDir, "refs")).isDirectory()
    );
  } catch {
    return false;
  }
}

/**
 * Whether a directory is the root of a repository, by the markers alone and without git being
 * asked: its `.git` is a repository's (a checkout's, a linked worktree's, a submodule's), or the
 * directory is itself a bare repository. For a walk that asks it of many directories
 * (`nested.ts`), where a git process for each would be the whole cost.
 */
export async function markedRepository(path: string): Promise<boolean> {
  return (
    typeof (await worktreeMarker(path)) === "object" || isBareRepository(path)
  );
}

/** A directory that is itself a repository with no work tree, as its markers and its config say (orca's `hasValidBareRepoMarkerSync`). */
function isBareRepository(path: string): boolean {
  if (!isCommonGitDirectory(path)) return false;
  // A config that says `bare = false` is a work tree's `.git`, not a bare repository.
  try {
    const config = readFileSync(join(path, "config"), "utf8");
    let core = false;
    for (const line of config.split(/\r?\n/)) {
      const section = /^\s*\[([^\]]+)\]/.exec(line);
      if (section !== null) {
        core = section[1]!.trim().toLowerCase() === "core";
        continue;
      }
      const bare = /^\s*bare\s*=\s*(.*?)\s*$/i.exec(line);
      if (core && bare !== null)
        return !["", "false", "no", "off", "0"].includes(
          configValue(bare[1]!).toLowerCase(),
        );
    }
  } catch {
    return false;
  }
  return true;
}

/** A config value as git reads it: a comment after it gone, its quotes off, a quote it escaped put back (orca's `normalizeGitConfigValue`). */
function configValue(raw: string): string {
  const unescaped = stripInlineComment(raw).trim().replace(/\\"/g, '"');
  const quoted =
    unescaped.length >= 2 &&
    ((unescaped.startsWith('"') && unescaped.endsWith('"')) ||
      (unescaped.startsWith("'") && unescaped.endsWith("'")));
  return quoted ? unescaped.slice(1, -1) : unescaped;
}

/** What comes before a `#` or `;` that is outside quotes (orca's `stripGitConfigInlineComment`). */
function stripInlineComment(value: string): string {
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "#" || char === ";") return value.slice(0, i);
  }
  return value;
}

/* ---------------------------------------------------------------- making one */

/** What git says when it has no author to commit as. */
const NO_AUTHOR =
  /Please tell me who you are|user\.name|user\.email|auto-detect email/i;

/** The last lines of what git said, for the end of a sentence. */
const said = (error: unknown): string => {
  const stderr = (error as { stderr?: unknown })?.stderr;
  const text =
    typeof stderr === "string" && stderr.trim() !== ""
      ? stderr
      : error instanceof Error
        ? error.message
        : String(error);
  return text
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(-3)
    .join("\n")
    .slice(0, 500);
};

/**
 * Make `dir` a repository with one empty commit on it (orca's `repos:create`): `git init`, then
 * `git commit --allow-empty -m "Initial commit"`, for a worktree needs a HEAD. What is left
 * behind on a failure is the caller's to take away; this says which step failed. A machine with
 * no git, and a git with no author configured, each say so in a sentence.
 */
export async function createRepository(
  dir: string,
  git = "git",
): Promise<void> {
  try {
    await runGit(git, ["init", "--quiet"], dir);
  } catch (error) {
    if ((error as GitError).code === "ENOENT")
      throw new Refusal(
        "no_git",
        "git is not installed on this machine, so a new project cannot be made a repository",
      );
    throw new Refusal("git_init_failed", `git init failed: ${said(error)}`, {
      detail: said(error),
    });
  }
  try {
    await runGit(
      git,
      ["commit", "--quiet", "--allow-empty", "-m", "Initial commit"],
      dir,
    );
  } catch (error) {
    if (NO_AUTHOR.test(said(error)))
      throw new Refusal(
        "git_identity_missing",
        'Git has no author configured. Run `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"`, then try again.',
      );
    throw new Refusal(
      "initial_commit_failed",
      `the first commit could not be made: ${said(error)}`,
      { detail: said(error) },
    );
  }
}
