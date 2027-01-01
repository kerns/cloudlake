-- Which language model writes for editors, as chosen in the dashboard or with `cloudlake ai`.
-- No row: as the Worker's own secrets say, if it has them. A row without settings: turned off.
CREATE TABLE ai_settings (
  project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  -- {"provider", "model", "url", "limit"}
  settings TEXT,
  -- The API key, encrypted with the Worker's SETUP_CODE: see ai.ts.
  key TEXT
) WITHOUT ROWID;
