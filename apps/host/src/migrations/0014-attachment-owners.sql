-- Files a message or a task's comment carries (`attachments.ts`), owned by one place.
--
-- A row belongs to the conversation of the message that carries it, or to the task of the comment:
-- exactly one of `conversation_id` and `task_id` is set, and its place must exist — each is a
-- foreign key with `ON DELETE CASCADE`, so a conversation or a task that goes takes its files' rows
-- with it. The old shape said the same in `owner_kind`/`owner_id`, which no delete could follow.
--
-- The bytes are not here: a file is `<data dir>/attachments/<owner>/<id>-<name>`, where `<owner>` is
-- the conversation's id or `task-<task id>`. The row is the truth; a file whose row is gone is found
-- and swept by `Attachments.sweep`, so no delete path has to remember it.
--
-- All times are epoch milliseconds. SQLite cannot add a constraint to a table, so this one is made
-- again and the rows that still name a place are moved into it.
CREATE TABLE attachment_new (
  id TEXT PRIMARY KEY,
  conversation_id TEXT REFERENCES conversation (id) ON DELETE CASCADE,
  task_id TEXT REFERENCES task (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  CHECK ((conversation_id IS NULL) <> (task_id IS NULL))
);

-- A row naming a place that no longer exists has nowhere to belong and is left behind.
INSERT INTO attachment_new (id, conversation_id, task_id, name, content_type, size, sha256, sent, created_at)
SELECT id,
       CASE WHEN owner_kind = 'conversation' THEN owner_id END,
       CASE WHEN owner_kind = 'task' THEN owner_id END,
       name,
       content_type,
       size,
       sha256,
       sent,
       created_at
  FROM attachment
 WHERE (owner_kind = 'conversation'
        AND EXISTS (SELECT 1 FROM conversation c WHERE c.id = attachment.owner_id))
    OR (owner_kind = 'task'
        AND EXISTS (SELECT 1 FROM task t WHERE t.id = attachment.owner_id));

DROP TABLE attachment;
ALTER TABLE attachment_new RENAME TO attachment;

-- A message's or a comment's files are read by its owner; a sweep reads what was never sent.
CREATE INDEX attachment_conversation ON attachment (conversation_id, created_at);
CREATE INDEX attachment_task ON attachment (task_id, created_at);
CREATE INDEX attachment_unsent ON attachment (sent, created_at);

-- A draft's file is kept a day, the cut `DRAFT_ATTACHMENT_TTL` holds; older ones go now rather than
-- on this host's next sweep.
DELETE FROM attachment
 WHERE sent = 0
   AND created_at < CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 86400000;
