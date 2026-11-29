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
 *   folds case, a POSIX root stays as it is. It and the reading of the markers are in
 *   `@setsuna/reposcan` (`packages/reposcan`), which the remote program reads them by too
 *   (`apps/remote`); they are exported from here as they were.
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
 * repository and would have a git process for each (`@setsuna/reposcan`'s `scanNested`).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { stat } from "node:fs/promises";
import {
  compareKey,
  markerRoot,
  markedRepository,
  realPath,
} from "@setsuna/reposcan";
import { basename, dirname, join, resolve, sep } from "node:path";
import { Refusal } from "./wire";

export { compareKey, markerRoot, markedRepository } from "@setsuna/reposcan";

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
