/*
 * A task's worktree, made on the remote machine by the rules the host applies on its own
 * (`apps/host/src/tasks/workspace.ts`, after orca): branch `setsuna/task-<N>`, or the next of
 * the task's names when another task of the repository has that one (the repository is shared by
 * every host and project that lists it, and numbers are a host's own), the worktree outside the
 * project under the remote program's root, found again by its path on a rerun (so asking twice is
 * the same as asking once), and removed only when it is clean. Git runs in a child process here,
 * where the repository is. The names are the host's own (`apps/host/src/tasks/graph.ts`).
 */
import { mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { runProgram } from "./run";

/** How long git has for one question of a worktree. */
const TIMEOUT_MS = 60_000;

/** What a task's branch is called before the task's number, as the host calls it (`apps/host/src/tasks/graph.ts`). */
const BRANCH = "setsuna/task";

/** A project's mark in its tasks' branches: the first eight marks of its id, which no project of any host shares. */
const projectMark = (projectId: string): string =>
  projectId.replaceAll("-", "").slice(0, 8);

/** The names a task's branch may take, the first first, as the host names them (`branchNames`). */
function branchNames(number: number, projectId: string): string[] {
  const marked = `${BRANCH}-${number}-${projectMark(projectId)}`;
  return [
    `${BRANCH}-${number}`,
    marked,
    ...Array.from({ length: 8 }, (_value, at) => `${marked}-${at + 2}`),
  ];
}

/** Where a page reads git's words of a worktree that was not made: the host puts them there (`tasks/runner.ts`). */
const WORDS = "Git's own words are in the SSH host's Details.";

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
      "Git did not do what the worktree needed. " + WORDS,
      run.stderr.trim() ||
        `git ${args.join(" ")} in ${cwd} answered ${run.code}`,
    );
  return run.stdout;
}

/** What git says of a branch that is checked out in another worktree. */
const TAKEN = /is already used by worktree at/;
/** What git says of a base that is not in the repository. */
const NO_BASE =
  /not a valid object name|unknown revision|invalid reference|not a tree|bad revision|unknown commit/;

/**
 * Why git would not add the worktree, in a sentence for a page that says which of the ways it
 * went: the branch is another worktree's; what the worktree starts at is not there; or anything
 * else. Git's own words stay for the Details.
 */
function refused(
  error: unknown,
  made: { branch: string; base: string | undefined },
): WorktreeFailure {
  if (!(error instanceof WorktreeFailure)) return error as WorktreeFailure;
  if (TAKEN.test(error.said))
    return new WorktreeFailure(
      `The branch ${made.branch} is checked out in another worktree of the repository, so this task's could not be made on it. ${WORDS}`,
      error.said,
    );
  if (made.base !== undefined && NO_BASE.test(error.said))
    return new WorktreeFailure(
      `The worktree could not be made: what it starts at, ${made.base}, is not in the repository. ${WORDS}`,
      error.said,
    );
  return error;
}

export interface WorktreeInput {
  readonly projectPath: string;
  readonly projectId: string;
  readonly number: number;
  /** Where worktrees live: `<root>/<project id>/task-<N>`. */
  readonly root: string;
  /** A branch, a commit or a `#number` the task starts from; the project's own commit when left out. */
  readonly base?: string | null | undefined;
  /**
   * The branch an earlier run of this task made its worktree on, when its worktree is gone: it
   * is made again on it. Left out, the task's first run: the first of its names that no other
   * task has.
   */
  readonly known?: string | null | undefined;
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
  const base = input.base?.trim();
  const known = input.known?.trim() || undefined;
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
  const cwd = prefix === "" ? path : join(path, prefix);
  // Made by an earlier run and still there: it is used as it is, on whatever branch it was made
  // (the first of the task's names, or one with the project's mark), which is read of it.
  if (await isDirectory(path)) {
    const on = await git(["rev-parse", "--abbrev-ref", "HEAD"], path, env)
      .then((out) => out.trim())
      .catch(() => "");
    return {
      path,
      cwd,
      branch:
        on === "" || on === "HEAD"
          ? (known ?? `${BRANCH}-${input.number}`)
          : on,
      created: false,
    };
  }
  await mkdir(dirname(path), { recursive: true });
  // The task's own branch when it had one, else its names in order; a name another task has (the
  // branch is there, and not this task's) is left to it. The path comes before the base only
  // once the branch is new; for a branch that exists, the path is the whole of it.
  const names =
    known === undefined ? branchNames(input.number, input.projectId) : [known];
  for (const branch of names) {
    const exists = await git(
      ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`],
      input.projectPath,
      env,
    )
      .then(() => true)
      .catch(() => false);
    if (exists && branch !== known) continue;
    await git(
      exists
        ? ["worktree", "add", path, branch]
        : [
            "worktree",
            "add",
            "-b",
            branch,
            path,
            ...(base === undefined || base === "" ? [] : [base]),
          ],
      input.projectPath,
      env,
    ).catch((error: unknown) => {
      throw refused(error, { branch, base });
    });
    return { path, cwd, branch, created: true };
  }
  throw new WorktreeFailure(
    `Every name this task's branch could take is taken by other worktrees of the repository. ${WORDS}`,
    `every name of the task's branch is taken: ${names.join(", ")}`,
  );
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
