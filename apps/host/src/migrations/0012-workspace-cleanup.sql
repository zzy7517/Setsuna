-- One run of the worktrees' rules (`tasks/cleanup.ts`): what it removed, what it kept, and why
-- each one was kept. The page reads the last few (`RUNS_KEPT`) to say what the tidying has done.
--
-- A run is kept and nothing else: the worktrees themselves are rows of `task_workspace`, or
-- directories nothing claims, and a question about one is answered by asking its machine. So a row
-- here is history, not state, and the newest is what a page shows first.
--
-- `rows` is the JSON of `WorkspaceCleanupRunRow[]`: a list, read whole, never queried into.
--
-- All times are epoch milliseconds.

CREATE TABLE workspace_cleanup_run (
  id TEXT PRIMARY KEY,
  -- What set it going: 'finished', 'startup', 'hourly', 'linked', 'settings' or 'run-now'.
  trigger TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0,
  kept INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  -- `WorkspaceCleanupRunRow[]`, as JSON.
  rows TEXT NOT NULL DEFAULT '[]'
);

-- The page reads the newest first, and the host drops all but the last few.
CREATE INDEX workspace_cleanup_run_recent ON workspace_cleanup_run (started_at);
