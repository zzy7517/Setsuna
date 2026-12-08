-- A chat-platform account whose direct messages are written into one group.
-- `token` is the bot token, or the app secret (DingTalk, Slack). `app_key` is the other
-- credential when a platform has two (DingTalk app key, Slack app-level token); it is not
-- returned to a client. The database lives in the data directory, which is the user's alone.

CREATE TABLE channel (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('telegram', 'discord', 'dingtalk', 'slack')),
  name TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  allowed_senders TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  token TEXT NOT NULL,
  app_key TEXT,
  cursor TEXT,
  mirror INTEGER NOT NULL DEFAULT 1 CHECK (mirror IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'disabled',
  last_error TEXT,
  last_message_at INTEGER,
  dropped_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX channel_conversation ON channel (conversation_id);
