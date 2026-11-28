/*
 * Ported from eta (`apps/eta/src/tasks/workspace.ts`), 0xfe-project/eta at the commit in
 * VENDORED.md, under the MIT license. Changed: not one shell script over a machine's transport but
 * git run in a child process here (`execFile`), since this host has the one machine the task's
 * project is on; the branch is `setsuna/task-<number>`, where eta's is `eta/task-<number>`; the
 * choice between the two modes (`workspaceChooser`) is `Tasks.workspaceFor` (`index.ts`); and
 * what a failure says is a sentence for a task's timeline (`WorktreeFailure`), where eta's is a
 * line for its shell: the project's path and git's own words are for the host's log, since a page
 * shows a failure only when it is a sentence (the client's `services/problem-text.ts`). A git
 * that is not there is said to be that; eta's one sentence takes it for a project that is no
 * repository.
 */
/**
 * Where a task's executor works.
 *
 * A task in `worktree` mode works in a git worktree of the project's repository, on the branch
 * `setsuna/task-<number>`, which starts at the commit the project's checkout is on unless the task
 * names another. The worktree lives outside the project's directory, in the host's own data
 * (`<data dir>/worktrees/<project id>/task-<number>`): the project's `git status` stays clean, the
 * path is a function of the task (so a rerun finds its way back to the same files), and it stays
 * while the task is open, since it holds the work that is being reviewed; a finished, archived or
 * deleted task's clean worktree is removed (`removeWorktree`). A task in `local` mode works in the
 * project's directory itself.
 */
import { execFile } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { branchOf } from "./graph";

const run = promisify(execFile);

const TIMEOUT_MS = 60_000;

/**
 * Why the worktree could not be made. `message` is a sentence for a task's timeline, written to
 * the rule a page reads a failure by (the client's `services/problem-text.ts`: it starts with a
 * letter, and holds no path, no code and nothing git said); `said` is what git said, or what was
 * asked of it, for the host's log.
 */
export class WorktreeFailure extends Error {
  constructor(
    message: string,
    readonly said: string,
  ) {
    super(message);
    this.name = "WorktreeFailure";
  }
}

/** A git that is not on the machine: the process could not be started. */
const NO_GIT =
  "Git is not installed on this machine, so the worktree could not be made: install git, or let the task work in the project's directory.";

/** A git that answered, and not with what was asked of it. */
const GIT_REFUSED =
  "Git did not do what the worktree needed. Its own words are in the host's log.";

/** What a failure of git says: its own last words, or that it could not be asked at all. */
function failedBy(error: unknown, what: string): WorktreeFailure {
  const failure = error as NodeJS.ErrnoException & {
    stderr?: string;
    code?: number | string;
  };
  if (failure.code === "ENOENT")
    return new WorktreeFailure(
      NO_GIT,
      `git could not be run: ${failure.message}`,
    );
  const words = (failure.stderr ?? "").trim();
  return new WorktreeFailure(
    GIT_REFUSED,
    words !== ""
      ? words
      : typeof failure.code === "number"
        ? `${what} (exit ${failure.code})`
        : `git could not be run: ${failure.message}`,
  );
}

/** Whether git's failure says the directory is in no work tree (it exits 128, saying so). */
const notARepository = (error: unknown): boolean =>
  /not a git repository/i.test((error as { stderr?: string }).stderr ?? "");

export interface Worktree {
  /** The worktree's root: the path the task shows and the next run finds. */
  path: string;
  /** Where the session works: the worktree's root, or the same subdirectory the project is in. */
  cwd: string;
  branch: string;
}

const isDirectory = async (path: string): Promise<boolean> =>
  stat(path)
    .then((found) => found.isDirectory())
    .catch(() => false);

/**
 * Make the worktree of a task, or find the one an earlier run made. `root` is the host's data
 * directory on this machine.
 */
export async function prepareWorktree(
  git: string,
  input: {
    projectPath: string;
    projectId: string;
    number: number;
    root: string;
    /**
     * The branch or commit the worktree starts at, as the task named it (`#N` already resolved to
     * `setsuna/task-<N>`). Absent is the project checkout's HEAD, which is where a worktree has
     * always started.
     */
    base?: string | null | undefined;
  },
): Promise<Worktree> {
  const branch = branchOf(input.number);
  const base = input.base?.trim();
  const ask = (args: string[], cwd = input.projectPath) =>
    run(git, ["-C", cwd, ...args], { timeout: TIMEOUT_MS }).catch(
      (error: unknown) => {
        throw failedBy(
          error,
          `could not make the worktree (${args.join(" ")})`,
        );
      },
    );
  if (!(await isDirectory(input.projectPath)))
    throw new WorktreeFailure(
      "The project's directory is not there, so the task's worktree could not be made.",
      `no such directory: ${input.projectPath}`,
    );
  // Whether the project is in a work tree. git's own "no" is a directory that is not in one;
  // any other way the question fails is the failure it is (a git that is not there, that did not
  // answer in time, that refused the directory).
  const inside = await run(
    git,
    ["-C", input.projectPath, "rev-parse", "--is-inside-work-tree"],
    { timeout: TIMEOUT_MS },
  ).then(
    () => true,
    (error: unknown) => {
      if (notARepository(error)) return false;
      throw failedBy(
        error,
        "could not make the worktree (rev-parse --is-inside-work-tree)",
      );
    },
  );
  if (!inside)
    throw new WorktreeFailure(
      "The project is not a git repository, so its tasks can only run in local mode.",
      `${input.projectPath} is not a git repository`,
    );
  // The project may be a directory of the repository: the worktree has the same one.
  const prefix = (await ask(["rev-parse", "--show-prefix"])).stdout
    .trim()
    .replace(/\/$/, "");
  const path = join(
    input.root,
    "worktrees",
    input.projectId,
    `task-${input.number}`,
  );
  if (!(await isDirectory(path))) {
    await mkdir(dirname(path), { recursive: true });
    const exists = await ask([
      "show-ref",
      "--verify",
      "--quiet",
      `refs/heads/${branch}`,
    ]).then(
      () => true,
      () => false,
    );
    // The path comes before the base only once the branch is new: `git worktree add -b <branch>
    // <path> <base>`. For a branch that exists, the path is the whole of it.
    if (exists) await ask(["worktree", "add", path, branch]);
    else
      await ask([
        "worktree",
        "add",
        "-b",
        branch,
        path,
        ...(base === undefined || base === "" ? [] : [base]),
      ]);
  }
  return {
    path,
    cwd: prefix === "" ? path : join(path, prefix),
    branch,
  };
}

/**
 * Take a task's worktree away once the task is finished, archived or deleted. Only a clean one
 * goes: uncommitted work is left where it is, and the branch always stays (it holds the commits,
 * and a task brought back makes its worktree again from it). Says what it did.
 */
export async function removeWorktree(
  git: string,
  input: { projectPath: string; path: string },
): Promise<"removed" | "kept" | "absent"> {
  const ask = (args: string[], cwd: string) =>
    run(git, ["-C", cwd, ...args], { timeout: TIMEOUT_MS }).catch(
      (error: unknown) => {
        // The files are only tidied, so a failure is only logged: the log wants git's own words.
        throw new Error(failedBy(error, "could not remove the worktree").said);
      },
    );
  if (!(await isDirectory(input.path))) return "absent";
  if (!(await isDirectory(input.projectPath))) return "absent";
  if ((await ask(["status", "--porcelain"], input.path)).stdout.trim() !== "")
    return "kept";
  await ask(["worktree", "remove", input.path], input.projectPath);
  return "removed";
}
