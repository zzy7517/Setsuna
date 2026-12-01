/*
 * The worktrees' cleanup: what each one holds, which of the user's rules it meets, and taking away
 * the ones that meet one.
 *
 * The model is orca's workspace cleanup (`stablyai/orca`, MIT, at the commit in `VENDORED.md`, and
 * `src/shared/workspace-cleanup/` there): a list that says why each worktree is kept, rules that
 * are off until asked for, a report of every run, and manual removal that reads each one again
 * before it goes. What is read and taken of a worktree is `@setsuna/reposcan`'s (`cleanup.ts`
 * there), the same on a machine reached over ssh.
 *
 * The one thing worth being careful about: **the verdict is decided in exactly one place**
 * (`verdictOf`), and both the page's "what would happen" and the run that happens go through it. A
 * preview drawn from a second copy of these rules is a preview that can disagree with the run, and
 * the user only finds out afterwards. So this function is pure — a task, what its machine said, the
 * settings, the time — and is tested on its own (`apps/host/test/cleanup.test.ts`).
 *
 * Rules never discard work. An automatic run removes a worktree only when nothing in it is
 * uncommitted and its ignored files — `.env`, a local config — have a copy in the project's
 * checkout, or the user says otherwise by hand. A worktree removed while a session's working
 * directory still points into it leaves that process nowhere to be, which is why the idle sessions
 * of a removed task are let go with it.
 */
import type {
  BoardTaskStatus,
  WorkspaceChanges,
  WorkspaceCleanupSettings,
  WorkspaceFactsView,
  WorkspaceKeepCause,
  WorkspaceRule,
  WorkspaceVerdict,
} from "@eta/client-contracts";

/** What a rule that counts days needs of a task: when it last moved. */
const daysSince = (from: number, now: number): number =>
  Math.floor((now - from) / (24 * 60 * 60 * 1000));

/** What the cleanup asks of one worktree to judge it. */
export interface VerdictInput {
  /** A task's worktree, or a directory under a machine's root that no task claims. */
  readonly kind: "task" | "leftover";
  /** Whether the machine it is on is linked: nothing is asked of one that is not. */
  readonly machineOnline: boolean;
  /** What its machine last said of it; null until a scan has asked. */
  readonly facts: WorkspaceFactsView | null;
  /** The task it belongs to; null for a leftover. */
  readonly task: {
    readonly status: BoardTaskStatus;
    readonly archived: boolean;
    /** When the task last moved: what a rule that counts days measures from. */
    readonly updatedAt: number;
    /**
     * It has subtasks of its own. A task that is done only because they all are waits for its
     * archive before its worktree goes — the work in it is the thing being reviewed (`README.md`).
     */
    readonly hasChildren: boolean;
    /** A run is going in it, on any lane. */
    readonly running: boolean;
  } | null;
  readonly settings: WorkspaceCleanupSettings;
}

/** Whether nothing in the worktree is uncommitted. */
const nothingUncommitted = (changes: WorkspaceChanges | null): boolean =>
  changes !== null &&
  changes.staged === 0 &&
  changes.unstaged === 0 &&
  changes.untracked === 0;

/**
 * The rules in the order they are looked for, and the first that matches is the one. `finished` is
 * what this host has always done; the other two count quiet days from the task's own last move.
 */
const matchedRule = (
  input: VerdictInput,
  now: number,
): { rule: WorkspaceRule } | { waiting: WorkspaceVerdict } | null => {
  const task = input.task;
  const facts = input.facts;
  if (task === null || facts === null) return null;

  // A parent that is done because its subtasks are has nothing to take away yet: its work is the
  // thing being reviewed, and only archiving ends that.
  const finishedForUs =
    (task.status === "done" || task.status === "cancelled") &&
    !(task.hasChildren && !task.archived);
  if (input.settings.finished && (finishedForUs || task.archived))
    return { rule: "finished" };

  const quiet = daysSince(task.updatedAt, now);

  // Its work has landed: every commit of its branch is in the project's checkout, so nothing in the
  // worktree is the only copy of anything. A branch with no commits of its own counts — git cannot
  // tell "landed" from "never started", and neither loses anything.
  const mergedDays = input.settings.merged;
  if (mergedDays !== null && facts.ahead === 0) {
    if (quiet >= mergedDays) return { rule: "merged" };
    return {
      waiting: {
        action: "keep",
        cause: "waiting",
        rule: "merged",
        waiting: { elapsedDays: quiet, afterDays: mergedDays },
      },
    };
  }

  const idleDays = input.settings.idle;
  if (idleDays !== null) {
    if (quiet >= idleDays) return { rule: "idle" };
    return {
      waiting: {
        action: "keep",
        cause: "waiting",
        rule: "idle",
        waiting: { elapsedDays: quiet, afterDays: idleDays },
      },
    };
  }

  return null;
};

/** Whether any rule is switched on at all. */
export const anyRuleOn = (settings: WorkspaceCleanupSettings): boolean =>
  settings.finished || settings.merged !== null || settings.idle !== null;

/**
 * What to do with one worktree, and why. Pure: the page's preview and the run that follows both
 * call this, so they cannot disagree.
 */
export function verdictOf(
  input: VerdictInput,
  now: number = Date.now(),
): WorkspaceVerdict {
  // 1. Nothing is asked of a machine that is not linked: even its leftovers are its own to list.
  if (!input.machineOnline) return { action: "keep", cause: "machine-offline" };

  // 2. The directory is gone. Not kept — the host drops the path it had for it — and not removed.
  if (input.facts !== null && input.facts.state === "missing")
    return { action: "keep", cause: "missing" };

  // 3. A run is working in it, on any lane.
  if (input.task !== null && input.task.running)
    return { action: "keep", cause: "run-going" };

  // 4. Git would not say of it, so nothing is known of what is inside.
  if (input.facts === null || input.facts.state === "unreadable")
    return { action: "keep", cause: "unreadable" };

  // 5. A directory no task claims: listed, and removed by hand alone.
  if (input.kind === "leftover") return { action: "keep", cause: "leftover" };

  // 6. No rule switched on: nothing is ever taken automatically.
  if (!anyRuleOn(input.settings)) return { action: "keep", cause: "rules-off" };

  // 7. The first rule that matches, one that counts days saying how far it has got.
  const matched = matchedRule(input, now);
  if (matched === null) return { action: "keep", cause: "no-rule-matched" };
  if ("waiting" in matched) return matched.waiting;
  const rule = matched.rule;

  // 9. A rule matched: the two protections are what still keeps it.
  if (!nothingUncommitted(input.facts.changes))
    return { action: "keep", cause: "uncommitted", rule };

  const atRisk = input.facts.atRisk;
  if (
    input.settings.keepIgnoredFiles &&
    atRisk !== null &&
    (atRisk.count > 0 || !atRisk.complete)
  )
    return { action: "keep", cause: "ignored-files", rule };

  return { action: "remove", rule };
}

/** A cause a run may write of a worktree it did not judge by the rules, in a sentence for a page. */
export const CAUSES: readonly WorkspaceKeepCause[] = [
  "machine-offline",
  "missing",
  "run-going",
  "unreadable",
  "rules-off",
  "waiting",
  "no-rule-matched",
  "uncommitted",
  "ignored-files",
  "leftover",
];
