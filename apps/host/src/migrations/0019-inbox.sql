-- One inbox row per task (or per chat draft). Read, archive and snooze live here, so a second
-- device and a chat agent see the same state. The activity itself stays in task_activity.

CREATE TABLE inbox_item (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  kind TEXT NOT NULL,
  unread INTEGER NOT NULL DEFAULT 1 CHECK (unread IN (0, 1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  snooze_until INTEGER,
  held INTEGER NOT NULL DEFAULT 0,
  woke TEXT,
  title TEXT NOT NULL,
  number INTEGER,
  detail TEXT NOT NULL DEFAULT '',
  status TEXT,
  actor_agent TEXT,
  conversation_id TEXT,
  message_id TEXT,
  source_id TEXT,
  at INTEGER NOT NULL,
  surfaced_at INTEGER NOT NULL
);

CREATE INDEX inbox_item_open ON inbox_item (archived, surfaced_at);
