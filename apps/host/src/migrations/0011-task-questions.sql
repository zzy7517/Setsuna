-- A question a task's executor asks the user (`ask_user`, `tasks/questions.ts`): the row the
-- inbox's card is drawn from, and the answer that starts the run after it.
--
-- The question belongs to a run and a task. A run's session is what a client matches the card to
-- the task by (`session_id`), since a question is answered where it was asked. One question
-- waits at a time for a task: the partial unique index is the rule (`R1`), so two can never be
-- pending together however they were asked.
--
-- An answered or cancelled question stays: the user reads what became of it, for a month.
--
-- All times are epoch milliseconds.

CREATE TABLE task_question (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  -- The run that asked. No cascade: a run outlives nothing here, and a question is read without it.
  run_id TEXT REFERENCES task_run (id) ON DELETE SET NULL,
  -- The run's session, which is where the card goes on a task's page.
  session_id TEXT,
  agent_id TEXT NOT NULL,
  -- The conversation the task came from, when it has one of those: where the user may read it.
  conversation_id TEXT,
  prompt TEXT NOT NULL,
  -- Why the agent asked, when it said.
  context TEXT,
  -- The options offered, as a JSON array of strings.
  options TEXT NOT NULL DEFAULT '[]',
  multi INTEGER NOT NULL DEFAULT 0 CHECK (multi IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'answered', 'canceled')
  ),
  -- What the user answered, as JSON (`InboxResponse`); NULL until they do.
  answer TEXT,
  -- Grows on every change, so a client can tell newer from a second copy.
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX task_question_pending ON task_question (task_id)
  WHERE status = 'pending';

-- The inbox asks for the pending ones first, newest first, and the settled ones after them.
CREATE INDEX task_question_inbox ON task_question (status, created_at);

-- Whether the run asked the user a question and is waiting for the answer (`Live.asked`). A run
-- on an SSH machine goes on there while no host reads it, and the host that takes it up again
-- ends it as a run that asked, not as one that went quiet.
ALTER TABLE task_run ADD COLUMN asked INTEGER NOT NULL DEFAULT 0;
