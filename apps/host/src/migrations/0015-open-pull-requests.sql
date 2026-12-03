-- Open pull requests found in task worktrees (`tasks/pull-requests.ts`).
--
-- Once collected, a row stands on its own: the task that led to it may go, and the list still
-- holds the PR until a later look finds it merged or closed. The page shows only `OPEN` rows;
-- other states stay briefly so a refresh can say what became of them without re-asking GitHub
-- for every closed one forever.
--
-- `id` is `owner/repo#number`. All times are epoch milliseconds.

CREATE TABLE open_pull_request (
  id TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  url TEXT NOT NULL,
  -- 'OPEN' | 'MERGED' | 'CLOSED'
  state TEXT NOT NULL,
  discovered_at INTEGER NOT NULL,
  checked_at INTEGER NOT NULL
);

CREATE INDEX open_pull_request_state ON open_pull_request (state);
