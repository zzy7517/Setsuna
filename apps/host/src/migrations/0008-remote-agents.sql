-- Agents on SSH machines, and connections the host keeps up across its own restart (the third
-- phase's fourth step).
--
-- A session on an SSH machine is the machine's: its stream is the daemon's records, and the host
-- folds them into its transcript. `remote_seq` is the machine's record the host's transcript
-- stands at: after the host's restart the session is taken up again from there, and what the
-- machine's session said meanwhile is not folded twice. NULL for a session on this machine.
ALTER TABLE session ADD COLUMN remote_seq INTEGER;

-- Whether the user asked for the connection to be kept up (`sshHosts.connect`, until a
-- `disconnect`): a host that is started again brings these up by itself, before anyone asks, so
-- that what runs on the machine is read on. Nothing else of a connection outlives the process.
ALTER TABLE ssh_connection ADD COLUMN kept INTEGER NOT NULL DEFAULT 0;

-- Whether a run already reported on its task (`finish_task`, or a mentioned agent's answer). A
-- run on an SSH machine goes on there while no host reads it, and the host that takes it up
-- again ends it as the run that reported, not as one that never did.
ALTER TABLE task_run ADD COLUMN reported INTEGER NOT NULL DEFAULT 0;
