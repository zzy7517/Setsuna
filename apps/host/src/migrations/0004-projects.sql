-- Projects as the page shows them: whether the directory is in a git work tree, and what the user
-- wrote about it for the agents that work there. These columns are this host's own (not eta's).
--
-- `git` is NULL until git has been asked: the host asks once about the projects it already has
-- when it starts (`projects.ts`, `probeExisting`), and writes what it heard. A machine with no
-- git never hears, and asks again next time.
--
-- All times are epoch milliseconds.

ALTER TABLE project ADD COLUMN git INTEGER;
ALTER TABLE project ADD COLUMN description TEXT NOT NULL DEFAULT '';

-- A project's page counts its tasks and says when one last moved: by project, every time the
-- projects are listed.
CREATE INDEX task_project ON task (project_id);
