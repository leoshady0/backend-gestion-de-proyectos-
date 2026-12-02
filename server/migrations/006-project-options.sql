CREATE TABLE project_options (
 id TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('business_unit','physical_location')),
 name TEXT NOT NULL,
 name_key TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id),
 created_at BIGINT NOT NULL,
 UNIQUE(kind,name_key)
);
ALTER TABLE projects ADD COLUMN business_unit_id TEXT REFERENCES project_options(id);
ALTER TABLE projects ADD COLUMN physical_location_id TEXT REFERENCES project_options(id);
