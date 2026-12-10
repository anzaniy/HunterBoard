-- Simple hit counters. No visitor identifiers, no IPs: the board view count is one integer.
CREATE TABLE IF NOT EXISTS stats (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO stats (name, value) VALUES ('board_views', 0);