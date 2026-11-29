-- The host's standing connection to an SSH host (ssh/connection.ts): how it last stood, and what
-- the host said of itself and of the computer once connected.
--
-- A row for each host that was asked to be connected. How the connection stands while the host
-- runs is the host's own, in memory, with a master `ssh` it holds; what is kept here outlives the
-- process, for a page opened after the host was stopped. Of that only how the last asking ended
-- is read back (auth-failed, reconnection-failed, error): any other status was a connection that
-- is gone with the process that held it, and reads as disconnected.
--
-- Nothing here is a secret: a failure's sentences are the host's own, and what ssh said of it;
-- the word a sign-in asked for is written nowhere.
--
-- All times are epoch milliseconds.

CREATE TABLE ssh_connection (
  host_id TEXT PRIMARY KEY REFERENCES ssh_host (id),
  status TEXT NOT NULL CHECK (
    status IN ('disconnected', 'connecting', 'deploying', 'connected', 'reconnecting', 'auth-failed', 'reconnection-failed', 'error')
  ),
  -- What is being done to bring the connection up; null when nothing is.
  stage TEXT CHECK (stage IS NULL OR stage IN ('probing', 'uploading', 'updating', 'starting', 'connecting')),
  -- Why it is not up, as the last try ended (ssh/failure.ts).
  failure_kind TEXT CHECK (
    failure_kind IS NULL OR failure_kind IN ('host-key', 'auth', 'refused', 'host-name', 'unreachable', 'timeout', 'other')
  ),
  failure_text TEXT,
  failure_next TEXT,
  -- The tries in a row that failed since the last time the user asked.
  attempts INTEGER NOT NULL DEFAULT 0,
  -- When the status last changed.
  at INTEGER NOT NULL,
  -- What Setsuna's remote program on the computer said of itself and of the computer (the third
  -- step's deploying): null until a program was put there and answered.
  remote_version TEXT,
  remote_node_version TEXT,
  remote_platform TEXT,
  remote_arch TEXT,
  remote_libc TEXT
);
