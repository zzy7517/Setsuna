-- Tasks run (`tasks/runs.ts`, `tasks/runner.ts`): one attempt of a task's executor at it, or the
-- turn of an agent that was mentioned on it. The table keeps the shape eta gave it (0xfe-project/eta,
-- MIT; see VENDORED.md: `0034`, `0036`, `0038`, `0048`, `0051`), without two columns: `session_key`
-- (a session is a row of this host's, not a file kept under a key) and `usage_counted` (no usage is
-- counted by run).
--
-- The row is the queue: a `queued` run waits for the task's previous run of its lane to end.
-- `session_id` is the session the run works in, which is also its
-- log: the transcript is the session's. No foreign key on it: a session deleted with its agent
-- leaves the run saying where it worked.
--
-- All times are epoch milliseconds.

CREATE TABLE task_run (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  -- The machine the run works on: this host has one, the primary.
  machine_id TEXT,
  -- NULL is the task's executor; an agent's id is one that was mentioned on the task and answers
  -- in its thread, without taking the work over.
  agent_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'starting', 'running', 'completed', 'failed', 'interrupted')
  ),
  -- Why a queued run waits, in the order the runner asks: is its machine there, is its lane free,
  -- is what its task waits for resolved. ('machine_full' stays in the CHECK: databases migrated
  -- before the per-machine limit was dropped may still hold it.)
  queue_reason TEXT CHECK (
    queue_reason IN ('machine_offline', 'task_busy', 'waiting_deps', 'machine_full')
  ),
  session_id TEXT,
  -- The run whose session this one carries on, when it was woken by a comment instead of opening a
  -- session of its own. A rerun leaves it NULL: a rerun forgets.
  continues_run_id TEXT REFERENCES task_run (id) ON DELETE SET NULL,
  -- The directory the session works in.
  workspace TEXT,
  -- Whether it was reminded once that a run ends with finish_task.
  nudged INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  -- The class of a failure, as the runtime sorted it, and whether the same may be asked again.
  error_code TEXT,
  retryable INTEGER,
  -- The last time the run itself moved.
  last_event_at INTEGER,
  -- It starts the work (a task's first run, a rerun), so it waits for the task's dependencies. A
  -- comment's wake and a mentioned agent's answer do not.
  waits_for_deps INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER
);

CREATE INDEX task_run_task ON task_run (task_id, created_at);
CREATE INDEX task_run_open ON task_run (status) WHERE status IN ('queued', 'starting', 'running');
CREATE INDEX task_run_session ON task_run (session_id) WHERE session_id IS NOT NULL;

-- A session belongs to a task when it is where the task's executor works, or an agent mentioned on
-- it answers: then `conversation_id` is NULL and `task_id` names the task. A conversation's session
-- has `task_id` NULL and is found as before (`session_live`). The task's runs name the session they
-- work in; the session names the task it is for, so nothing that looks a conversation's session up
-- by its conversation finds a task's.
ALTER TABLE session ADD COLUMN task_id TEXT REFERENCES task (id) ON DELETE CASCADE;

CREATE INDEX session_task ON session (task_id);
CREATE INDEX session_live_task ON session (agent_id, task_id) WHERE retired = 0;
