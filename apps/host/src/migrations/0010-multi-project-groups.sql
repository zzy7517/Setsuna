-- A group binds several projects, the first of them the one `conversation.project_id` names: the
-- one its members' sessions start in. The order is the order they were picked in, and position 0
-- is that first one. A group has at least one row; the column on `conversation` stays, and is the
-- copy of that row's project, so what reads a conversation's project is unchanged.
--
-- All times are epoch milliseconds.

-- The index `0001` made for a conversation's project is renamed: an index and a table share one
-- namespace, and the link table below is named for what it holds. It is the same index.
DROP INDEX conversation_project;
CREATE INDEX conversation_of_project ON conversation (project_id);

CREATE TABLE conversation_project (
  conversation_id TEXT NOT NULL REFERENCES conversation (id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, project_id)
);

-- A project's page lists the groups that work in it, in any position.
CREATE INDEX conversation_project_of_project ON conversation_project (project_id);

INSERT INTO conversation_project (conversation_id, project_id, position)
  SELECT id, project_id, 0 FROM conversation;

-- Where a task works, one row a project. Position 0 is the one `task.project_id` names; its path
-- and branch are `task.worktree_path` and `task.worktree_branch`, kept equal, so what reads a
-- task's own worktree is unchanged. A task with no project has no row.
--
-- `path` is written when a run makes the worktree and cleared when it is taken away; `branch` stays
-- once made, so a run again finds (or makes again) the branch the task's work is on.
CREATE TABLE task_workspace (
  task_id TEXT NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  path TEXT,
  branch TEXT,
  PRIMARY KEY (task_id, project_id)
);

-- A project's page lists the tasks that work in it, in any position.
CREATE INDEX task_workspace_of_project ON task_workspace (project_id);

INSERT INTO task_workspace (task_id, project_id, position, path, branch)
  SELECT id, project_id, 0, worktree_path, worktree_branch FROM task
  WHERE project_id IS NOT NULL;
