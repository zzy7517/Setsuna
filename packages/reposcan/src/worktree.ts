/*
 * A task's worktree, made and taken away: the rules both programs apply — the host on its own
 * machine (`apps/host/src/tasks/workspace.ts`) and the remote program on a machine reached over
 * ssh (`apps/remote/src/daemon/services.ts`) — where each had a copy, line for line, and the two
 * had drifted.
 *
 * What is here is the knowledge: the branch a worktree is made on (`branches.ts`), the git
 * command each step runs, how its answer is read and which way a refusal went (a branch another
 * worktree has, a base that is not there, anything else), and the sentence a page reads a
 * failure by, with git's own words apart for the log. What is not here is how a git process is
 * started on a machine: that is the runner handed in (`GitRunner`), the host's `execFile` and the
 * remote program's process group each staying where it is. The worktree lives outside the
 * project, under the root given (`<root>/<project id>/task-<number>`): the project's `git status`
 * stays clean, the path is a function of the task (so a rerun finds its way back to the same
 * files), and it stays while the task is open, since it holds the work that is being reviewed; a
 * finished, archived or deleted task's clean worktree is removed (`removeWorktree`), the branch
 * always staying, for it holds the commits and a task brought back makes its worktree again from
 * it. A task in `local` mode works in the project's directory itself, and is not here.
 *
 * Ported from eta (`apps/eta/src/tasks/workspace.ts`, 0xfe-project/eta at the commit in
 * VENDORED.md, MIT; see VENDORED.md). Changed: not one shell script over a machine's transport
 * but git in a child process; the branch is `setsuna/task-<number>`, where eta's is
 * `eta/task-<number>`, or the next of the task's names; and what a failure says is a sentence for
 * a task's timeline, where eta's is a line for its shell: the project's path and git's own words
 * are for the log, since a page shows a failure only when it is a sentence (the client's
 * `services/problem-text.ts`). A git that is not there is said to be that; eta's one sentence
 * takes it for a project that is no repository.
 *
 * The two programs did not say quite the same, and each is kept as it said it. Where git's own
 * words are read is of the build (`WORDS`); the rest is drift, kept in `SAYINGS` and `INSIDE` and
 * named there, so that it is seen side by side and can be decided once.
 */
import { mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { branchNames, branchOf } from "./branches";

/** Which program is asking. The two differ by where a page reads git's words, and by the drift named below. */
export type Build = "host" | "remote";

/** Where a page reads git's words of a worktree that was not made: the host puts them there (`tasks/runner.ts`), or the SSH host's Details. */
const WORDS: Readonly<Record<Build, string>> = {
  host: "Git's own words are in the host's log.",
  remote: "Git's own words are in the SSH host's Details.",
};

/** A git that answered, and not with what was asked of it. */
const refused = (build: Build): string =>
  `Git did not do what the worktree needed. ${WORDS[build]}`;

/**
 * What each build says that the other does not. Of the build is `WORDS` alone; each of these is
 * drift from when the two were a copy each, and a page may have read it, so each is kept as its
 * program said it:
 *
 * - the project's directory not there, and the project no repository: the host says what it means
 *   for the task;
 * - no git: the host says what to do;
 * - a git that did not answer in time: the host's does not tell that apart from any other
 *   refusal (its git is stopped without a word), the remote program's does;
 * - every name taken: the host names the first of them in the sentence.
 */
const SAYINGS: Readonly<
  Record<
    Build,
    {
      readonly directoryMissing: string;
      readonly noRepository: string;
      readonly gitMissing: string;
      readonly gitTimedOut: string;
      readonly namesTaken: (names: readonly string[]) => string;
    }
  >
> = {
  host: {
    directoryMissing:
      "The project's directory is not there, so the task's worktree could not be made.",
    noRepository:
      "The project is not a git repository, so its tasks can only run in local mode.",
    gitMissing:
      "Git is not installed on this machine, so the worktree could not be made: install git, or let the task work in the project's directory.",
    gitTimedOut: refused("host"),
    namesTaken: (names) =>
      `Every name this task's branch could take is taken by other worktrees of the repository, ${names[0]} with them. ${WORDS.host}`,
  },
  remote: {
    directoryMissing: "The project's directory is not there.",
    noRepository: "The project is not a git repository.",
    gitMissing: "Git is not installed on this machine.",
    gitTimedOut: "Git did not answer in time.",
    namesTaken: () =>
      `Every name this task's branch could take is taken by other worktrees of the repository. ${WORDS.remote}`,
  },
};

/**
 * How the answer of `rev-parse --is-inside-work-tree` is read, when git gave one: drift, kept as
 * each read it. The host takes the exit code (git answered, and did not refuse); the remote
 * program takes git's word. They differ only where git answers 0 and says `false`: a directory
 * inside the `.git` of a repository is, to the host, in a work tree.
 */
const INSIDE: Readonly<Record<Build, (stdout: string) => boolean>> = {
  host: () => true,
  remote: (stdout) => stdout.trim() === "true",
};

/** What git says of a directory that is in no work tree (it refuses, saying so). */
const NOT_A_REPOSITORY = /not a git repository/i;
/** What git says of a branch that is checked out in another worktree. */
const TAKEN = /is already used by worktree at/;
/** What git says of a base that is not in the repository. */
const NO_BASE =
  /not a valid object name|unknown revision|invalid reference|not a tree|bad revision|unknown commit/;

/**
 * Why the worktree could not be made or taken away. `message` is a sentence for a task's
 * timeline, written to the rule a page reads a failure by (the client's
 * `services/problem-text.ts`: it starts with a letter, and holds no path, no code and nothing git
 * said); `said` is what git said, or what was asked of it, for the host's log, and on an SSH
 * machine for that host's Details.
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

/**
 * Git's answer to a question: its stdout when it did as asked, else how it did not — there is
 * no git to run, it did not answer in time, or it answered and not as asked — with what it said,
 * or what was asked of it, for the log (`said`).
 */
export type GitReply =
  | { readonly ok: true; readonly stdout: string }
  | {
      readonly ok: false;
      readonly why: "missing" | "timeout" | "refused";
      readonly said: string;
    };

/**
 * How git is asked on this machine: the one thing each program gives of its own. `what` is the
 * question, for what is said of it in the log when git itself said nothing. A question is asked
 * in `cwd`, as `git -C <cwd> <args>`, with no shell between.
 */
export interface GitRunner {
  readonly build: Build;
  ask(args: readonly string[], cwd: string, what: string): Promise<GitReply>;
}

export interface WorktreeInput {
  readonly projectPath: string;
  readonly projectId: string;
  readonly number: number;
  /** Where worktrees live: `<root>/<project id>/task-<N>`. */
  readonly root: string;
  /**
   * The branch or commit the worktree starts at, as the task named it (`#N` already resolved to
   * that task's branch). Absent is the project checkout's HEAD, which is where a worktree has
   * always started.
   */
  readonly base?: string | null | undefined;
  /**
   * The branch an earlier run of this task made its worktree on, when its worktree is gone
   * (finished work, and the task brought back): it is made again on it. Absent, the task's
   * first run: the branch is the first of its names that no other task has.
   */
  readonly known?: string | null | undefined;
}

export interface Worktree {
  /** The worktree's root: the path the task shows and the next run finds. */
  readonly path: string;
  /** Where the session works: the worktree's root, or the same subdirectory the project is in. */
  readonly cwd: string;
  readonly branch: string;
  /** Made by this call, and not found from an earlier run. */
  readonly created: boolean;
}

/** What became of taking a worktree away: it went, it is kept for work not committed, or there was none. */
export type WorktreeRemoval = "removed" | "kept" | "absent";

/** The failure of a question git did not answer as asked, in the sentence of its kind. */
function failed(
  runner: GitRunner,
  answer: Extract<GitReply, { ok: false }>,
): WorktreeFailure {
  const sayings = SAYINGS[runner.build];
  return new WorktreeFailure(
    answer.why === "missing"
      ? sayings.gitMissing
      : answer.why === "timeout"
        ? sayings.gitTimedOut
        : refused(runner.build),
    answer.said,
  );
}

/**
 * Why git would not add the worktree, in a sentence for the timeline that says which of the
 * ways it went: the branch is another worktree's; what the worktree starts at is not there; or
 * anything else. Git's own words stay for the log and the Details.
 */
function refusedBy(
  runner: GitRunner,
  answer: Extract<GitReply, { ok: false }>,
  made: { branch: string; base: string | undefined },
): WorktreeFailure {
  const words = WORDS[runner.build];
  if (TAKEN.test(answer.said))
    return new WorktreeFailure(
      `The branch ${made.branch} is checked out in another worktree of the repository, so this task's could not be made on it. ${words}`,
      answer.said,
    );
  if (made.base !== undefined && NO_BASE.test(answer.said))
    return new WorktreeFailure(
      `The worktree could not be made: what it starts at, ${made.base}, is not in the repository. ${words}`,
      answer.said,
    );
  return failed(runner, answer);
}

const isDirectory = async (path: string): Promise<boolean> =>
  (await stat(path).catch(() => undefined))?.isDirectory() === true;

/**
 * Make the worktree of a task, or find the one an earlier run made (`WorktreeInput`). The
 * worktree is on the branch `setsuna/task-<N>`, or the next of the task's names when another task
 * of the repository has that one, and starts at the commit the project's checkout is on unless
 * the task names another. A worktree still there from an earlier run is used as it is, on
 * whatever branch it was made on. A project that is no repository is said to be that, as a task
 * in `local` mode works in its directory; so is a git that is not there.
 */
export async function prepareWorktree(
  runner: GitRunner,
  input: WorktreeInput,
): Promise<Worktree> {
  const build = runner.build;
  const base = input.base?.trim();
  const known = input.known?.trim() || undefined;
  /** Git's stdout, or the failure thrown. */
  const ask = async (
    args: readonly string[],
    cwd: string,
    what: string,
  ): Promise<string> => {
    const answer = await runner.ask(args, cwd, what);
    if (answer.ok) return answer.stdout;
    throw failed(runner, answer);
  };
  if (!(await isDirectory(input.projectPath)))
    throw new WorktreeFailure(
      SAYINGS[build].directoryMissing,
      `no such directory: ${input.projectPath}`,
    );
  // Whether the project is in a work tree. git's own "no" is a directory that is not in one;
  // any other way the question fails is the failure it is (a git that is not there, that did not
  // answer in time, that refused the directory).
  const question = await runner.ask(
    ["rev-parse", "--is-inside-work-tree"],
    input.projectPath,
    "could not make the worktree (rev-parse --is-inside-work-tree)",
  );
  let inside: boolean;
  if (question.ok) inside = INSIDE[build](question.stdout);
  else if (NOT_A_REPOSITORY.test(question.said)) inside = false;
  else throw failed(runner, question);
  if (!inside)
    throw new WorktreeFailure(
      SAYINGS[build].noRepository,
      `${input.projectPath} is not a git repository`,
    );
  // The project may be a directory of the repository: the worktree has the same one.
  const prefix = (
    await ask(
      ["rev-parse", "--show-prefix"],
      input.projectPath,
      "could not make the worktree (rev-parse --show-prefix)",
    )
  )
    .trim()
    .replace(/\/$/, "");
  const path = join(input.root, input.projectId, `task-${input.number}`);
  const cwd = prefix === "" ? path : join(path, prefix);
  // Made by an earlier run and still there: it is used as it is, on whatever branch it was made
  // (the first of the task's names, or one with the project's mark), which is read of it.
  if (await isDirectory(path)) {
    const on = await ask(
      ["rev-parse", "--abbrev-ref", "HEAD"],
      path,
      "could not make the worktree (rev-parse --abbrev-ref HEAD)",
    )
      .then((out) => out.trim())
      .catch(() => "");
    return {
      path,
      cwd,
      branch:
        on === "" || on === "HEAD" ? (known ?? branchOf(input.number)) : on,
      created: false,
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
    // Any way this question fails is a branch there is not, a worktree's not being made of it.
    const exists = await ask(
      ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`],
      input.projectPath,
      `could not make the worktree (show-ref --verify --quiet refs/heads/${branch})`,
    )
      .then(() => true)
      .catch(() => false);
    if (exists && branch !== known) continue;
    const made = await runner.ask(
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
      `could not make the worktree (worktree add ${branch})`,
    );
    if (!made.ok) throw refusedBy(runner, made, { branch, base });
    return { path, cwd, branch, created: true };
  }
  throw new WorktreeFailure(
    SAYINGS[build].namesTaken(names),
    `every name of the task's branch is taken: ${names.join(", ")}`,
  );
}

/**
 * Take a task's worktree away once the task is finished, archived or deleted. Only a clean one
 * goes: uncommitted work is left where it is (`kept`), and the branch always stays (it holds the
 * commits, and a task brought back makes its worktree again from it). A question git does not
 * answer is thrown (`WorktreeFailure`): the files are only tidied, so it is for the caller to say
 * how little is made of it.
 */
export async function removeWorktree(
  runner: GitRunner,
  input: { readonly projectPath: string; readonly path: string },
): Promise<WorktreeRemoval> {
  const ask = async (args: readonly string[], cwd: string): Promise<string> => {
    const answer = await runner.ask(args, cwd, "could not remove the worktree");
    if (answer.ok) return answer.stdout;
    throw failed(runner, answer);
  };
  if (!(await isDirectory(input.path))) return "absent";
  if (!(await isDirectory(input.projectPath))) return "absent";
  if ((await ask(["status", "--porcelain"], input.path)).trim() !== "")
    return "kept";
  await ask(["worktree", "remove", input.path], input.projectPath);
  return "removed";
}

/** The worktrees git knows of a repository, one path each. */
export async function listWorktrees(
  runner: GitRunner,
  projectPath: string,
): Promise<string[]> {
  const answer = await runner.ask(
    ["worktree", "list", "--porcelain"],
    projectPath,
    "could not list the worktrees",
  );
  if (!answer.ok) throw failed(runner, answer);
  return answer.stdout
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));
}
