-- Files a message or a task's comment carries (`attachments.ts`).
--
-- A row is made when an upload's last chunk lands, and belongs to the conversation or the task it
-- was uploaded for: `owner_kind` says which, and `owner_id` names it. `sent` says whether a
-- message or a comment carries it yet: a file uploaded into a draft is not sent, and one no draft
-- ever sends is dropped (`Attachments.sweep`).
--
-- The bytes are not here: a file is `<data dir>/attachments/<id>/<name>`, and the name is in this
-- row because a file on disk must not be named by what a client sent. `size` and `sha256` are what
-- arrived, kept so a file can be checked against what was announced.
--
-- All times are epoch milliseconds.
CREATE TABLE attachment (
  id TEXT PRIMARY KEY,
  owner_kind TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- A message's or a comment's files are read by its owner; a sweep reads what was never sent.
CREATE INDEX attachment_owner ON attachment (owner_kind, owner_id, created_at);
CREATE INDEX attachment_unsent ON attachment (sent, created_at);
