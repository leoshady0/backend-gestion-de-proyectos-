ALTER TABLE tasks ADD COLUMN start_date TEXT NOT NULL DEFAULT '';
ALTER TABLE subtasks ADD COLUMN start_date TEXT NOT NULL DEFAULT '';
CREATE TABLE schedule_imports (
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL REFERENCES projects(id),
 source_hash TEXT NOT NULL,
 source_name TEXT NOT NULL,
 task_count INTEGER NOT NULL,
 subtask_count INTEGER NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id),
 created_at BIGINT NOT NULL,
 UNIQUE(project_id,source_hash)
);
