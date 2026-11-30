-- The per-machine limit on runs is gone: a queued run no longer waits for a slot on its
-- machine (`machine_full` left the queue with it, and the host stopped reading the column), so
-- `max_active_runs` has no reader left. `0001` itself is left as it was applied: its checksum is
-- what a data directory remembers, and a migration that changed after it was applied is refused.
--
-- A departure from eta's `machine` table, as `MachineView` losing the field already was.

ALTER TABLE machine DROP COLUMN max_active_runs;
