-- The files a task's description carries (`attachments.ts`), as a comment's `data.attachments`
-- does for a comment. Kept on the task itself: the description is Markdown, and the files sit
-- beside it so an edit can keep or replace them, and the executor is told of them with the brief.
--
-- The column is a JSON array of AttachmentView (`id`, `name`, `contentType`, `size`). Empty is
-- `[]`. The bytes stay under `attachment` / `<data dir>/attachments/task-<id>/`; this column is
-- only which of those files the description still names.
ALTER TABLE task ADD COLUMN description_attachments TEXT NOT NULL DEFAULT '[]';
