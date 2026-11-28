/*
 * Ported from eta (`apps/eta/src/tasks/workspace.ts`), 0xfe-project/eta at the commit in
 * VENDORED.md, under the MIT license. Changed: not one shell script over a machine's transport but
 * git run in a child process here (`execFile`), since this host has the one machine the task's
 * project is on; the branch is `setsuna/task-<number>`, where eta's is `eta/task-<number>`; and
 * the choice between the two modes (`workspaceChooser`) is `Tasks.workspaceFor` (`index.ts`).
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

const run = promisify(execFile);

const TIMEOUT_MS = 60_000;

/** The branch of a task's worktree. */
export const branchOf = (number: number): string => `setsuna/task-${number}`;

/** What a failure of git says: its own last words, or that it could not be asked at all. */
function saidBy(error: unknown, what: string): Error {
  const failure = error as NodeJS.ErrnoException & {
    stderr?: string;
    code?: number | string;
  };
  const words = (failure.stderr ?? "").trim();
  if (words !== "") return new Error(words);
  if (typeof failure.code === "number")
    return new Error(`${what} (exit ${failure.code})`);
  return new Error(`git could not be run: ${failure.message}`);
}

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
        throw saidBy(error, `could not make the worktree (${args.join(" ")})`);
      },
    );
  if (!(await isDirectory(input.projectPath)))
    throw new Error(`no such directory: ${input.projectPath}`);
  const inside = await ask(["rev-parse", "--is-inside-work-tree"]).then(
    () => true,
    () => false,
  );
  if (!inside)
    throw new Error(
      `${input.projectPath} is not a git repository, so its tasks can only run in local mode`,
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
        throw saidBy(error, "could not remove the worktree");
      },
    );
  if (!(await isDirectory(input.path))) return "absent";
  if (!(await isDirectory(input.projectPath))) return "absent";
  if ((await ask(["status", "--porcelain"], input.path)).stdout.trim() !== "")
    return "kept";
  await ask(["worktree", "remove", input.path], input.projectPath);
  return "removed";
}
