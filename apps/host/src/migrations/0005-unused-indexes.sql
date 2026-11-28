-- Three indexes that `0003-task-runs.sql` made and no query reads are taken away: a session is
-- found by its id, never by its task (the sessions of a deleted task are let go from what the host
-- holds in memory, `Sessions.forgetTask`), and a run's session is read off the run's own row.
-- `0003` itself is left as it was applied: its checksum is what a data directory remembers, and a
-- migration that changed after it was applied is refused.
--
-- This host's own (not a change of eta's schema).

DROP INDEX IF EXISTS task_run_session;
DROP INDEX IF EXISTS session_task;
DROP INDEX IF EXISTS session_live_task;
