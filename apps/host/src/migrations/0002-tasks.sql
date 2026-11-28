-- The task board. A task has a number, so that a conversation can say "#12" and mean one task for
-- good, and a timeline of what happened to it. The tables keep the shape eta gave them
-- (0xfe-project/eta, MIT; see VENDORED.md), without what belongs to Captain and without the table
-- of runs (tasks do not run yet), so the views its clients read are the views this host writes.
--
-- All times are epoch milliseconds.

-- The number is the row id, and AUTOINCREMENT is what makes it never reused: without it SQLite
-- hands out max+1, and deleting the newest task would give its number to the next one.
CREATE TABLE task (
  number INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo' CHECK (
    status IN ('backlog', 'todo', 'in_progress', 'in_review', 'done', 'blocked', 'cancelled')
  ),
  -- The agent that made it; NULL is the user. No foreign key: a task outlives its author.
  created_by_agent TEXT,
  -- The agent that executes it, when that is not the maker. No foreign key, for the same reason.
  assignee_agent TEXT,
  -- The conversation it is discussed in, and, for good, the one it came from: the executor's
  -- result is posted there.
  conversation_id TEXT REFERENCES conversation (id) ON DELETE SET NULL,
  origin_conversation_id TEXT REFERENCES conversation (id) ON DELETE SET NULL,
  -- The project the executor works in.
  project_id TEXT REFERENCES project (id) ON DELETE SET NULL,
  -- Where the executor works: a git worktree of the project's own, or the project's directory.
  -- The worktree's path and branch are written when the first run makes it.
  workspace_mode TEXT NOT NULL DEFAULT 'local' CHECK (workspace_mode IN ('worktree', 'local')),
  -- The branch or commit the worktree starts at, as the maker named it; NULL is the checkout's HEAD.
  base_branch TEXT,
  worktree_path TEXT,
  worktree_branch TEXT,
  -- The task it is a subtask of. A parent with subtasks does not run, and takes its status from
  -- them (`tasks/graph.ts`). Deleting a parent leaves its subtasks on the board, parentless.
  parent_id TEXT REFERENCES task (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- Put away from the board's lists (NULL: on the board), by `auto` (the host, for a finished task
  -- left quiet), `user`, or an agent's id. Anything new on an archived task brings it back.
  archived_at INTEGER,
  archived_by TEXT
);

CREATE INDEX task_updated ON task (updated_at);
CREATE INDEX task_conversation ON task (conversation_id);
CREATE INDEX task_parent ON task (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX task_archived ON task (archived_at);

-- What happened to a task, in order (the row order is the order): the timeline its page reads.
-- `kind` says what; `data` has the details of that kind. `run_id` names the run an entry is about,
-- for the `run_*` kinds, once tasks run.
CREATE TABLE task_activity (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  run_id TEXT,
  kind TEXT NOT NULL CHECK (
    kind IN (
      'created', 'comment', 'status', 'title', 'description', 'conversation', 'artifact',
      'run_queued', 'run_started', 'run_completed', 'run_failed', 'run_interrupted', 'run_nudged',
      'dependency', 'parent', 'subtask', 'archived', 'unarchived'
    )
  ),
  actor TEXT NOT NULL CHECK (actor IN ('user', 'agent', 'system')),
  -- No foreign key, like `message.agent_id`: what an agent did stays after it is gone.
  actor_agent TEXT,
  body TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE INDEX task_activity_task ON task_activity (task_id, kind);
-- The archiver asks every task for its newest entry.
CREATE INDEX task_activity_newest ON task_activity (task_id, created_at);

-- Tasks wait for other tasks. An edge says "this task does not start before that one is resolved":
-- in review or done, or only done when `require_done` is set. A task can wait for many, and many
-- can wait for one. The rules (what resolves, what is a cycle) are `tasks/graph.ts`; this is rows.
CREATE TABLE task_dependency (
  task_id TEXT NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  depends_on_id TEXT NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  require_done INTEGER NOT NULL DEFAULT 0 CHECK (require_done IN (0, 1)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (task_id, depends_on_id),
  CHECK (task_id <> depends_on_id)
);

CREATE INDEX task_dependency_target ON task_dependency (depends_on_id);
