/*
 * A task's worktree, made on the remote machine by the rules the host applies on its own
 * (`apps/host/src/tasks/workspace.ts`, after orca): branch `setsuna/task-<N>`, the worktree
 * outside the project under the remote program's root, found again by its path on a rerun (so
 * asking twice is the same as asking once), and removed only when it is clean. Git runs in a
 * child process here, where the repository is.
 */
import { mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { runProgram } from "./run";

/** How long git has for one question of a worktree. */
const TIMEOUT_MS = 60_000;

/** What a worktree could not be made or removed for, in a sentence for a page. */
export class WorktreeFailure extends Error {
  constructor(
    message: string,
    /** What git or the filesystem said, for the Details. */
    readonly said: string,
  ) {
    super(message);
    this.name = "WorktreeFailure";
  }
}

const isDirectory = (path: string): Promise<boolean> =>
  stat(path)
    .then((found) => found.isDirectory())
    .catch(() => false);

/** Git's answer, or what it said; nothing of git at all is said so too. */
async function git(
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const run = await runProgram("git", ["-C", cwd, ...args], {
    env,
    limitMs: TIMEOUT_MS,
  });
  if (run.missing)
    throw new WorktreeFailure(
      "Git is not installed on this machine.",
      "git could not be run",
    );
  if (run.timedOut)
    throw new WorktreeFailure(
      "Git did not answer in time.",
      `git ${args.join(" ")} in ${cwd} did not answer in ${TIMEOUT_MS} ms`,
    );
  if (run.code !== 0)
    throw new WorktreeFailure(
      "Git did not do what the worktree needed.",
      run.stderr.trim() ||
        `git ${args.join(" ")} in ${cwd} answered ${run.code}`,
    );
  return run.stdout;
}

export interface WorktreeInput {
  readonly projectPath: string;
  readonly projectId: string;
  readonly number: number;
  /** Where worktrees live: `<root>/<project id>/task-<N>`. */
  readonly root: string;
  /** A branch, a commit or a `#number` the task starts from; the project's own commit when left out. */
  readonly base?: string | null | undefined;
}

export interface Worktree {
  readonly path: string;
  /** Where the project's own part of the worktree is (the directory of the project inside the repository). */
  readonly cwd: string;
  readonly branch: string;
  readonly created: boolean;
}

export async function prepareWorktree(
  input: WorktreeInput,
  env: NodeJS.ProcessEnv,
): Promise<Worktree> {
  const branch = `setsuna/task-${input.number}`;
  const base = input.base?.trim();
  if (!(await isDirectory(input.projectPath)))
    throw new WorktreeFailure(
      "The project's directory is not there.",
      `no such directory: ${input.projectPath}`,
    );
  const inside = await git(
    ["rev-parse", "--is-inside-work-tree"],
    input.projectPath,
    env,
  )
    .then((out) => out.trim() === "true")
    .catch((error: unknown) => {
      if (/not a git repository/i.test((error as WorktreeFailure).said))
        return false;
      throw error;
    });
  if (!inside)
    throw new WorktreeFailure(
      "The project is not a git repository.",
      `${input.projectPath} is not a git repository`,
    );
  const prefix = (
    await git(["rev-parse", "--show-prefix"], input.projectPath, env)
  )
    .trim()
    .replace(/\/$/, "");
  const path = join(input.root, input.projectId, `task-${input.number}`);
  let created = false;
  if (!(await isDirectory(path))) {
    await mkdir(dirname(path), { recursive: true });
    const exists = await git(
      ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`],
      input.projectPath,
      env,
    )
      .then(() => true)
      .catch(() => false);
    if (exists)
      await git(["worktree", "add", path, branch], input.projectPath, env);
    else
      await git(
        [
          "worktree",
          "add",
          "-b",
          branch,
          path,
          ...(base === undefined || base === "" ? [] : [base]),
        ],
        input.projectPath,
        env,
      );
    created = true;
  }
  return {
    path,
    cwd: prefix === "" ? path : join(path, prefix),
    branch,
    created,
  };
}

export async function removeWorktree(
  input: {
    projectPath: string;
    path: string;
  },
  env: NodeJS.ProcessEnv,
): Promise<"removed" | "kept" | "absent" | "unclean"> {
  if (!(await isDirectory(input.path))) return "absent";
  if (!(await isDirectory(input.projectPath))) return "absent";
  if ((await git(["status", "--porcelain"], input.path, env)).trim() !== "")
    return "unclean";
  await git(["worktree", "remove", input.path], input.projectPath, env);
  return "removed";
}

/** The worktrees git knows of a repository, one path each. */
export async function listWorktrees(
  projectPath: string,
  env: NodeJS.ProcessEnv,
): Promise<string[]> {
  const listed = await git(
    ["worktree", "list", "--porcelain"],
    projectPath,
    env,
  );
  return listed
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));
}
