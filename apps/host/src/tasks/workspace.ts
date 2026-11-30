/*
 * Ported from eta (`apps/eta/src/tasks/workspace.ts`), 0xfe-project/eta at the commit in
 * VENDORED.md, under the MIT license. Changed: not one shell script over a machine's transport but
 * git run in a child process here (`execFile`), since this host has the one machine the task's
 * project is on; the branch is `setsuna/task-<number>`, where eta's is `eta/task-<number>`, or
 * the next of the task's names when another task of the repository has that one (`graph.ts`,
 * `branchNames`); the choice between the two modes (`workspaceChooser`) is
 * `Tasks.workspaceFor` (`index.ts`); and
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
 * names another; when another task of the repository has that branch (the repository is shared by
 * every host and project that lists it, and numbers are a host's own), the task's branch is the
 * next of its names, with the project's mark in it. The worktree lives outside the project's
 * directory, in the host's own data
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
import { branchNames, branchOf } from "./graph";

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

/** Where a page reads git's words of a worktree that was not made: after a sentence that says what went wrong. */
const WORDS = "Git's own words are in the host's log.";

/** Every name the task's branch could take is another worktree's. */
const NAMES_TAKEN = (branch: string): string =>
  `Every name this task's branch could take is taken by other worktrees of the repository, ${branch} with them. ${WORDS}`;

/** What git says of a branch that is checked out in another worktree. */
const TAKEN = /is already used by worktree at/;

/** What git says of a base that is not in the repository. */
const NO_BASE =
  /not a valid object name|unknown revision|invalid reference|not a tree|bad revision|unknown commit/;

/**
 * Why git would not add the worktree, in a sentence for the timeline that says which of the
 * ways it went: the branch is another worktree's; what the worktree starts at is not there; or
 * anything else. Git's own words stay for the log and the Details.
 */
function refusedBy(
  error: unknown,
  made: { branch: string; base: string | undefined },
): WorktreeFailure {
  const failure = failedBy(
    error,
    `could not make the worktree (worktree add ${made.branch})`,
  );
  if (TAKEN.test(failure.said))
    return new WorktreeFailure(
      `The branch ${made.branch} is checked out in another worktree of the repository, so this task's could not be made on it. ${WORDS}`,
      failure.said,
    );
  if (made.base !== undefined && NO_BASE.test(failure.said))
    return new WorktreeFailure(
      `The worktree could not be made: what it starts at, ${made.base}, is not in the repository. ${WORDS}`,
      failure.said,
    );
  return failure;
}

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
     * that task's branch). Absent is the project checkout's HEAD, which is where a worktree has
     * always started.
     */
    base?: string | null | undefined;
    /**
     * The branch an earlier run of this task made its worktree on, when its worktree is gone
     * (finished work, and the task brought back): it is made again on it. Absent, the task's
     * first run: the branch is the first of its names that no other task has.
     */
    known?: string | null | undefined;
  },
): Promise<Worktree> {
  const base = input.base?.trim();
  const known = input.known?.trim() || undefined;
  const cwd = (prefix: string): string =>
    prefix === ""
      ? join(input.root, "worktrees", input.projectId, `task-${input.number}`)
      : join(
          input.root,
          "worktrees",
          input.projectId,
          `task-${input.number}`,
          prefix,
        );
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
  // Made by an earlier run and still there: it is used as it is, on whatever branch it was made
  // (the first of the task's names, or one with the project's mark), which is read of it.
  if (await isDirectory(path)) {
    const on = await ask(["rev-parse", "--abbrev-ref", "HEAD"], path)
      .then((out) => out.stdout.trim())
      .catch(() => "");
    return {
      path,
      cwd: cwd(prefix),
      branch:
        on === "" || on === "HEAD" ? (known ?? branchOf(input.number)) : on,
    };
  }
  await mkdir(dirname(path), { recursive: true });
  // The task's own branch when it had one, else its names in order; a name another task has (the
  // branch is there, and not this task's) is left to it. The path comes before the base only
  // once the branch is new: `git worktree add -b <branch> <path> <base>`; for a branch that
  // exists, the path is the whole of it.
  const names =
    known === undefined ? branchNames(input.number, input.projectId) : [known];
  for (const branch of names) {
    const exists = await ask([
      "show-ref",
      "--verify",
      "--quiet",
      `refs/heads/${branch}`,
    ]).then(
      () => true,
      () => false,
    );
    if (exists && branch !== known) continue;
    // Asked directly, so that git's own words come as they are to the sentence made of them.
    await run(
      git,
      [
        "-C",
        input.projectPath,
        ...(exists
          ? ["worktree", "add", path, branch]
          : [
              "worktree",
              "add",
              "-b",
              branch,
              path,
              ...(base === undefined || base === "" ? [] : [base]),
            ]),
      ],
      { timeout: TIMEOUT_MS },
    ).catch((error: unknown) => {
      throw refusedBy(error, { branch, base });
    });
    return { path, cwd: cwd(prefix), branch };
  }
  throw new WorktreeFailure(
    NAMES_TAKEN(names[0]!),
    `every name of the task's branch is taken: ${names.join(", ")}`,
  );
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
