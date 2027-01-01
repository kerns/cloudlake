CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE members (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('administrator', 'editor', 'viewer')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
) WITHOUT ROWID;
CREATE INDEX members_user ON members(user_id);

-- `object` names the Durable Object. A dataset deleted and made again gets a
-- new one, so nothing of the old one can come back. `addon_for`: the dataset
-- this one belongs to, when it holds the tasks of its editors.
CREATE TABLE datasets (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  acl_mode TEXT NOT NULL CHECK (acl_mode IN ('public', 'private')),
  object TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  addon_for TEXT,
  PRIMARY KEY (project_id, name)
) WITHOUT ROWID;

-- Only a SHA-256 of each secret is stored.
-- A session works in the one project it was started for. `browser` is where it
-- came from, so that signing out ends all of that browser.
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  browser TEXT
) WITHOUT ROWID;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE INDEX sessions_browser ON sessions(browser) WHERE browser IS NOT NULL;

-- The one-time code a login page hands to Studio, which swaps it for a session.
CREATE TABLE login_codes (
  hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  browser TEXT
) WITHOUT ROWID;

-- A browser somebody signed in with. Its cookie only works on the sign-in page,
-- never as a credential for the API: that is why these are not in `sessions`.
CREATE TABLE browsers (
  hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX browsers_user ON browsers(user_id);

-- Whoever changes a password or removes somebody, here or from the command
-- line, cannot forget these.
CREATE TRIGGER browsers_password AFTER UPDATE OF password ON users
BEGIN
  DELETE FROM browsers WHERE user_id = NEW.id;
END;
CREATE TRIGGER browsers_member AFTER DELETE ON members
BEGIN
  DELETE FROM browsers WHERE user_id = OLD.user_id AND project_id = OLD.project_id;
END;

CREATE TABLE login_failures (
  subject TEXT PRIMARY KEY,
  failures INTEGER NOT NULL,
  resets_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE tokens (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('administrator', 'editor', 'viewer')),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
CREATE INDEX tokens_project ON tokens(project_id);

CREATE TABLE cors_origins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  origin TEXT NOT NULL,
  allow_credentials INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, origin)
);

-- What Studio remembers per user: column choices, favourites, preferences.
CREATE TABLE user_values (
  user_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, scope, key)
) WITHOUT ROWID;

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

-- The other Cloudlakes of the same Cloudflare account, for the menu in the
-- dashboard. The command line writes them, as a Worker cannot look around in
-- its account: one row for each admin here who is also an admin there, so that
-- nobody learns the name of one they do not manage. It is as fresh as the last
-- command that opened, updated or changed one of them.
CREATE TABLE others (
  email TEXT NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  PRIMARY KEY (email, url)
) WITHOUT ROWID;

-- What AI was asked per day (UTC): the daily limit is held here.
CREATE TABLE ai_usage (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, day)
) WITHOUT ROWID;

-- Which language model writes for editors, as chosen in the dashboard or with `cloudlake ai`.
-- No row, or a row without settings: turned off. (A local server has a stand-in until there is a row.)
CREATE TABLE ai_settings (
  project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  -- {"provider", "model", "url", "limit"}
  settings TEXT,
  -- The API key, encrypted with the Worker's SETUP_CODE: see ai.ts.
  key TEXT
) WITHOUT ROWID;
