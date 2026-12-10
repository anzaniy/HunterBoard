CREATE TABLE IF NOT EXISTS content (
  kind TEXT NOT NULL,
  slug TEXT NOT NULL,
  data TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (kind, slug)
);

CREATE TABLE IF NOT EXISTS content_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  slug TEXT NOT NULL,
  data TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  saved_at TEXT NOT NULL DEFAULT (datetime('now')),
  saved_by TEXT
);

CREATE INDEX IF NOT EXISTS content_kind_position ON content (kind, position);
CREATE INDEX IF NOT EXISTS versions_kind_slug ON content_versions (kind, slug, id DESC);