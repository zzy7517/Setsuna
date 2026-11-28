-- The first schema. agent, machine, project, conversation, participant and message keep the
-- shape eta gave them (0xfe-project/eta, MIT; see VENDORED.md), so the views its clients read are
-- the views this host writes. session, session_entry, usage and setting are this host's own: an
-- agent's work is an oar session, and what it said is kept here.
--
-- All times are epoch milliseconds.

-- A computer sessions run on. This host has exactly one, the primary; the others are a later
-- step, and the table is here so nothing that names a machine has to change then.
CREATE TABLE machine (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('primary', 'daemon', 'ssh')),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'offline', 'pending')),
  fingerprint TEXT,
  home TEXT,
  os TEXT,
  max_active_runs INTEGER NOT NULL DEFAULT 2 CHECK (max_active_runs BETWEEN 1 AND 20),
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER
);

CREATE UNIQUE INDEX machine_one_primary ON machine (kind) WHERE kind = 'primary';

-- An agent: a configuration (a name, standing instructions, and what answers for it), never a
-- container. It owns no sessions and no conversations. What answers for it is always an external
-- runtime reached through oar; there is no agent loop of this host's own.
CREATE TABLE agent (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  persona TEXT NOT NULL DEFAULT '',
  runtime TEXT NOT NULL,
  -- `runtime:modelId` in the runtime's own names; NULL is the runtime's default.
  model TEXT,
  thinking_level TEXT,
  machine_id TEXT REFERENCES machine (id) ON DELETE SET NULL,
  system_role TEXT,
  avatar_seed TEXT,
  avatar_seeds TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- A directory on a machine. Every agent also gets one of its own (`agent_home`), where a chat
-- with it alone lives.
CREATE TABLE project (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL REFERENCES machine (id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'project' CHECK (kind IN ('project', 'agent_home')),
  owner_agent_id TEXT REFERENCES agent (id) ON DELETE SET NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (machine_id, path)
);

-- A conversation: one timeline in one project, with agents taking part. There is no table of
-- wakes: a wake is a reply row in `message`, which carries its own status and the row that woke it.
CREATE TABLE conversation (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('group', 'captain')),
  name TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT '',
  decided TEXT NOT NULL DEFAULT '',
  -- The conversation's own steward: who a message that names nobody goes to.
  steward_id TEXT REFERENCES agent (id) ON DELETE SET NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  -- How far the user has read; the unread count is the distance past it.
  read_seq INTEGER NOT NULL DEFAULT 0,
  -- The newest row's seq, kept here so a new row's seq is allocated in one statement.
  last_seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX conversation_project ON conversation (project_id);

-- One runtime session: an agent's side of a conversation, as the runtime holds it. `native_id` is
-- what the runtime calls it, kept so the same conversation is opened again after a restart or an
-- idle release. When the runtime no longer has it, the side moves to a new row and this one is
-- `retired`: what it said stays, and the new row starts where the runtime starts.
CREATE TABLE session (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agent (id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversation (id) ON DELETE CASCADE,
  runtime TEXT NOT NULL,
  native_id TEXT,
  cwd TEXT NOT NULL,
  model TEXT,
  retired INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- The newest entry's seq, as `conversation.last_seq` is for messages.
  last_seq INTEGER NOT NULL DEFAULT 0,
  -- How full the model's context was when the runtime last said: kept so a client opened after a
  -- restart knows it too. `context_observed_at` NULL is no reading yet, and `context_reason` says
  -- why the reading is none (compacted, another model...) when it is none.
  context_used INTEGER,
  context_window INTEGER,
  context_observed_at INTEGER,
  -- The model the reading was taken under, as the runtime named it.
  context_model TEXT,
  -- When the runtime last compacted the conversation, which empties what the reading measured.
  context_compacted_at INTEGER,
  context_reason TEXT
);

CREATE INDEX session_conversation ON session (conversation_id);
CREATE INDEX session_live ON session (agent_id, conversation_id) WHERE retired = 0;

-- Who takes part. `session_id` is the session that holds this agent's side of the conversation
-- (made on its first wake), and `last_seq` is how far it has been shown the timeline: what it is
-- told at its next wake is what came after.
CREATE TABLE participant (
  conversation_id TEXT NOT NULL REFERENCES conversation (id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agent (id) ON DELETE CASCADE,
  session_id TEXT REFERENCES session (id) ON DELETE SET NULL,
  last_seq INTEGER NOT NULL DEFAULT 0,
  invited_at INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, agent_id)
);

CREATE INDEX participant_agent ON participant (agent_id);

-- The timeline. `seq` is per conversation and is the order it is read in; a reply takes its place
-- when it is queued and keeps it while its text arrives, so `revision` grows and `seq` does not.
-- `agent_id` has no foreign key: a row outlives the agent that wrote it.
CREATE TABLE message (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversation (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('message', 'mention', 'system', 'task_draft', 'task_card')),
  author TEXT NOT NULL CHECK (author IN ('user', 'agent', 'system', 'captain')),
  agent_id TEXT,
  text TEXT NOT NULL DEFAULT '',
  thinking TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'done' CHECK (
    status IN ('queued', 'working', 'waiting_for_input', 'done', 'failed', 'stopping', 'stopped')
  ),
  revision INTEGER NOT NULL DEFAULT 1,
  mentions TEXT NOT NULL DEFAULT '[]',
  -- The user row a branch of the conversation descends from; what the wake budget counts
  -- agent-to-agent mentions under.
  root_message_id TEXT,
  -- For a reply, the row that woke it.
  reply_to_id TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (conversation_id, seq)
);

-- What a user message woke, agent to agent (`data.wokeBy` says which a mention woke:
-- what the wake budget counts).
CREATE INDEX message_wakes ON message (conversation_id, root_message_id) WHERE author = 'agent';

-- What is in flight, which is all a restart and the agents' status ever ask about.
CREATE INDEX message_active ON message (status)
  WHERE status IN ('queued', 'working', 'waiting_for_input', 'stopping');

-- What a session heard and said, in the message shapes the clients read (`AgentMessage`): an
-- append-only log, the newest window of which is the session's transcript.
CREATE TABLE session_entry (
  session_id TEXT NOT NULL REFERENCES session (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  entry_id TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, seq)
);

-- One row per assistant message: what it cost. "No data" is NULL tokens, never 0.
CREATE TABLE usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  session_id TEXT REFERENCES session (id) ON DELETE SET NULL,
  agent_id TEXT,
  conversation_id TEXT,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input INTEGER,
  output INTEGER,
  cache_read INTEGER,
  cache_write INTEGER,
  reasoning INTEGER,
  total INTEGER,
  -- The runtime told cache counters apart from the rest of the input; 0 is a real zero then.
  cache_reported INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('ok', 'error', 'aborted')),
  error TEXT
);

CREATE INDEX usage_at ON usage (at);
CREATE INDEX usage_session ON usage (session_id);

-- What the host remembers that is not a row of anything: the recent places, the approvals.
CREATE TABLE setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
