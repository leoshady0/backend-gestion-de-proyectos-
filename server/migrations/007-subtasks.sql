CREATE TABLE subtasks (
 id TEXT PRIMARY KEY,
 task_id TEXT NOT NULL REFERENCES tasks(id),
 name TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL CHECK(status IN ('todo','doing','done')),
 priority TEXT NOT NULL CHECK(priority IN ('Alta','Media','Baja')),
 owner_id TEXT REFERENCES users(id),
 due_date TEXT NOT NULL DEFAULT '',
 created_at BIGINT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX subtasks_parent ON subtasks(task_id);
