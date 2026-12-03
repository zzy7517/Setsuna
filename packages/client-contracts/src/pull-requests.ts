/*
 * Open pull requests the host has found in task worktrees, kept as a set of their own once
 * discovered: the board no longer owns them, and a later look at GitHub drops ones that merged
 * or closed.
 *
 * The host finds them by asking `gh` in each task's worktree (or of a known `owner/repo` + head
 * branch), and refreshes every tracked open one on a timer. Opening a task's page asks for one
 * look of that task (`pullRequests.scanTask`). The page draws only `OPEN` rows; closed history
 * may stay in the store briefly.
 */

/** GitHub's words for a pull request's life, as `gh` reports them. */
export type OpenPullRequestState = "OPEN" | "MERGED" | "CLOSED";

/** One tracked pull request, as the open list draws it. */
export interface OpenPullRequestView {
  /** `owner/repo#number`. */
  id: string;
  /** `owner/repo`. */
  repo: string;
  number: number;
  title: string;
  /** The PR body; null when empty or unknown. */
  body: string | null;
  url: string;
  state: OpenPullRequestState;
  /** When it was first collected. */
  discoveredAt: number;
  /** When its state was last asked of GitHub. */
  checkedAt: number;
}

/* ------------------------------------------------------------------ sections */

/** `pullRequests`: eager at startup; pushed when a scan or a refresh moves the list. */
export interface PullRequestSections {
  /** Currently open ones only. */
  list: OpenPullRequestView[];
  report: {
    /** A discovery or refresh is going now. */
    scanning: boolean;
    /** When every task worktree was last looked at for new open PRs. */
    lastScanAt: number | null;
    /** When tracked open PRs were last asked for their state. */
    lastRefreshAt: number | null;
  };
}

/* ------------------------------------------------------------------ operations */

/** `pullRequests.scan`: discover from task worktrees and refresh tracked open ones. */
export interface PullRequestsScanResult {
  /** How many worktrees were asked (success or soft failure). */
  looked: number;
  /** How many new open PRs were collected this pass. */
  discovered: number;
  /** How many already-tracked open PRs were re-checked. */
  refreshed: number;
}

/** `pullRequests.scanTask`: look at one task's worktrees for open PRs. */
export interface PullRequestsScanTaskInput {
  taskId: string;
}
export interface PullRequestsScanTaskResult {
  looked: number;
  discovered: number;
}
