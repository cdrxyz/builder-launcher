CREATE TABLE IF NOT EXISTS shared_resources (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1,
  document TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (owner_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_shared_resources_owner ON shared_resources(owner_id);

CREATE TABLE IF NOT EXISTS resource_shares (
  id TEXT PRIMARY KEY,
  resource_id TEXT NOT NULL,
  invited_email TEXT NOT NULL,
  user_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  invited_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(resource_id, invited_email),
  FOREIGN KEY (resource_id) REFERENCES shared_resources(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (invited_by) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_resource_shares_resource ON resource_shares(resource_id);
CREATE INDEX IF NOT EXISTS idx_resource_shares_email ON resource_shares(invited_email, status);
CREATE INDEX IF NOT EXISTS idx_resource_shares_user ON resource_shares(user_id, status);
