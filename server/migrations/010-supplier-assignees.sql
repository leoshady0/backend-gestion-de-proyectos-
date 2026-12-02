CREATE TABLE suppliers (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL,
 name_key TEXT NOT NULL UNIQUE,
 created_by TEXT NOT NULL REFERENCES users(id),
 created_at BIGINT NOT NULL
);
ALTER TABLE tasks ADD COLUMN supplier_id TEXT REFERENCES suppliers(id) CHECK(supplier_id IS NULL OR owner_id IS NULL);
ALTER TABLE subtasks ADD COLUMN supplier_id TEXT REFERENCES suppliers(id) CHECK(supplier_id IS NULL OR owner_id IS NULL);
