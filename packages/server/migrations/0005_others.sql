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
