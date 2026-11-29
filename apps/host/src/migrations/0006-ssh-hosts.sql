-- SSH hosts (ssh/hosts.ts), as orca adds them (stablyai/orca, MIT; see VENDORED.md): a computer
-- reached with the system `ssh`, whose folders can be walked and added as projects.
--
-- A host is a machine too: a project is a machine and a path, so every row here has a row of
-- kind 'ssh' in `machine` (machine_id). Nothing here is a secret: the identity file is a path,
-- and the key itself, its passphrase and the agent are ssh's to deal with.
--
-- Removing a host is forgetting it (removed_at is set): its projects leave the lists, and stay
-- recorded, so they come back when the same computer, port and user is added again. The machine
-- row is kept for the same reason: a project refers to it, and deleting it would take the
-- project with it (machine is referenced ON DELETE CASCADE). The reference below has no action
-- on purpose: a machine that is an SSH host cannot be deleted while this says so.
--
-- All times are epoch milliseconds.

CREATE TABLE ssh_host (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL UNIQUE REFERENCES machine (id),
  -- What the list calls it; empty is user@host, else the host.
  label TEXT NOT NULL DEFAULT '',
  -- What ssh is given: a host name, or an alias of ~/.ssh/config.
  host TEXT NOT NULL,
  port INTEGER NOT NULL DEFAULT 22 CHECK (port BETWEEN 1 AND 65535),
  -- Empty: what ssh finds by itself.
  username TEXT NOT NULL DEFAULT '',
  -- Empty: the agent and ssh's own identities. A path; never a key.
  identity_file TEXT NOT NULL DEFAULT '',
  proxy_command TEXT NOT NULL DEFAULT '',
  jump_host TEXT NOT NULL DEFAULT '',
  -- The alias of ~/.ssh/config this host is, when `host` is one.
  config_host TEXT,
  source TEXT NOT NULL CHECK (source IN ('manual', 'ssh-config')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- The last time the host was asked to connect (sshHosts.test).
  last_test_at INTEGER,
  last_test_ok INTEGER CHECK (last_test_ok IN (0, 1)),
  -- Why it failed, as ssh's words were sorted (ssh/failure.ts).
  last_test_kind TEXT CHECK (
    last_test_kind IN ('host-key', 'auth', 'refused', 'host-name', 'unreachable', 'timeout', 'other')
  ),
  last_test_text TEXT,
  last_test_next TEXT,
  -- Set when the host was forgotten.
  removed_at INTEGER
);

-- The same computer, port and user is one host, among those not forgotten. A host name and a
-- user name are compared without regard to case, as ssh and DNS compare them.
CREATE UNIQUE INDEX ssh_host_endpoint ON ssh_host (host COLLATE NOCASE, port, username COLLATE NOCASE)
  WHERE removed_at IS NULL;
