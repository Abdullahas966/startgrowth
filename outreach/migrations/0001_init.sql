-- Start Growth outreach: initial schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS batches (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  filename     TEXT,
  source       TEXT NOT NULL DEFAULT 'upload',   -- upload | api
  rows_total   INTEGER NOT NULL DEFAULT 0,
  rows_added   INTEGER NOT NULL DEFAULT 0,
  rows_skipped INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS prospects (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id      INTEGER REFERENCES batches(id),
  company       TEXT NOT NULL,
  website       TEXT,
  domain        TEXT,
  country       TEXT,
  sector        TEXT,
  contact_name  TEXT,
  contact_role  TEXT,
  email         TEXT NOT NULL,
  linkedin      TEXT,
  language      TEXT,
  subject       TEXT NOT NULL,
  body          TEXT NOT NULL,
  score         REAL,
  reason        TEXT,                 -- why this company, from the radar
  source_url    TEXT,
  status        TEXT NOT NULL DEFAULT 'new',  -- new | sent | failed | skipped | replied
  error         TEXT,
  provider_id   TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  sent_at       TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS prospects_email ON prospects(email);
CREATE INDEX IF NOT EXISTS prospects_status ON prospects(status);
CREATE INDEX IF NOT EXISTS prospects_domain ON prospects(domain);
CREATE INDEX IF NOT EXISTS prospects_batch ON prospects(batch_id);
CREATE INDEX IF NOT EXISTS prospects_sent_at ON prospects(sent_at);

-- Addresses that must never be emailed (unsubscribed, bounced, or added by hand)
CREATE TABLE IF NOT EXISTS suppression (
  email      TEXT PRIMARY KEY,
  reason     TEXT NOT NULL DEFAULT 'unsubscribed',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
