/*
 * A worktree's verdict in the user's words: why it is kept, or what would take it away.
 *
 * The causes are the host's (`packages/client-contracts/src/workspaces.ts`, decided in one place by
 * `tasks/cleanup.ts`), so this is a sentence for each and nothing else: a page that decided why a
 * worktree stays would be a second copy of the rules.
 */
import type {
  WorkspaceKeepCause,
  WorkspaceRule,
  WorkspaceView,
  WorkspaceVerdict,
} from "@eta/client-contracts";
import { uiText } from "../i18n";

/** The rule that takes a worktree away, in a sentence. */
export function ruleText(rule: WorkspaceRule): string {
  return uiText(
    rule === "finished"
      ? "workspacesRuleFinished"
      : rule === "merged"
        ? "workspacesRuleMerged"
        : "workspacesRuleIdle",
  );
}

/** Why a worktree is kept. */
export function causeText(cause: WorkspaceKeepCause): string {
  switch (cause) {
    case "machine-offline":
      return uiText("workspacesKeepMachineOffline");
    case "missing":
      return uiText("workspacesKeepMissing");
    case "run-going":
      return uiText("workspacesKeepRunGoing");
    case "unreadable":
      return uiText("workspacesKeepUnreadable");
    case "rules-off":
      return uiText("workspacesKeepRulesOff");
    case "waiting":
      return uiText("workspacesKeepWaiting");
    case "uncommitted":
      return uiText("workspacesKeepUncommitted");
    case "ignored-files":
      return uiText("workspacesKeepIgnoredFiles");
    case "leftover":
      return uiText("workspacesKeepLeftover");
    case "no-rule-matched":
      return uiText("workspacesKeepNoRule");
  }
}

/** What the rules would do with it, or did: one sentence, with the days a waiting rule counts. */
export function verdictText(verdict: WorkspaceVerdict): string {
  if (verdict.action === "remove")
    return uiText("workspacesWouldGo", { rule: ruleText(verdict.rule) });
  if (verdict.cause === "waiting" && verdict.waiting !== undefined)
    return uiText("workspacesKeepWaiting", {
      elapsed: verdict.waiting.elapsedDays,
      after: verdict.waiting.afterDays,
    });
  return causeText(verdict.cause);
}

/** One line of what a machine last said of a worktree: its changes, and how far ahead it is. */
export function factsText(view: WorkspaceView): string {
  const facts = view.facts;
  if (facts === null) return uiText("workspacesNotScanned");
  const changes = facts.changes;
  const work =
    changes === null ||
    (changes.staged === 0 && changes.unstaged === 0 && changes.untracked === 0)
      ? uiText("workspacesClean")
      : uiText("workspacesChanges", {
          staged: changes.staged,
          unstaged: changes.unstaged,
          untracked: changes.untracked,
        });
  const ahead =
    facts.ahead === null
      ? ""
      : facts.ahead === 0
        ? uiText("workspacesAheadNone")
        : uiText("workspacesAhead", { ahead: facts.ahead });
  return ahead === "" ? work : `${work} · ${ahead}`;
}
