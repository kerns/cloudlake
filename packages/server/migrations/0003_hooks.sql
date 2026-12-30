-- Webhooks. The secret signs what is sent, so it is kept as it is; the API
-- shows it once, when the webhook is made.
CREATE TABLE hooks (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  description TEXT,
  dataset TEXT NOT NULL,
  url TEXT NOT NULL,
  method TEXT NOT NULL,
  api_version TEXT NOT NULL,
  -- {"on": […], "filter", "projection"}
  rule TEXT NOT NULL,
  include_drafts INTEGER NOT NULL,
  include_all_versions INTEGER NOT NULL,
  headers TEXT NOT NULL,
  secret TEXT,
  disabled INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, name)
);
