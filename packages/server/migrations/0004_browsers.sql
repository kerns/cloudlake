-- A browser somebody signed in with. Its cookie only works on the sign-in page,
-- never as a credential for the API: that is why these are not in `sessions`.
CREATE TABLE browsers (
  hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX browsers_user ON browsers(user_id);

-- Where a session came from, so that signing out ends all of that browser.
ALTER TABLE sessions ADD COLUMN browser TEXT;
CREATE INDEX sessions_browser ON sessions(browser) WHERE browser IS NOT NULL;
ALTER TABLE login_codes ADD COLUMN browser TEXT;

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
