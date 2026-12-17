-- Start Growth outreach: initial schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS batches (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  filename     TEXT,
  report_id    TEXT,                             -- radar report_id, when the file has one
  source       TEXT NOT NULL DEFAULT 'upload',   -- upload | api
  rows_total   INTEGER NOT NULL DEFAULT 0,
  rows_added   INTEGER NOT NULL DEFAULT 0,
  rows_updated INTEGER NOT NULL DEFAULT 0,
  rows_skipped INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS prospects (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id TEXT NOT NULL,        -- radar key (e.g. "sa:sensape.com"); for flat files "email:<address>"
  batch_id       INTEGER REFERENCES batches(id),   -- file that first added it
  last_batch_id  INTEGER REFERENCES batches(id),   -- file that last refreshed it
  last_report_id TEXT,
  company        TEXT NOT NULL,
  website        TEXT,
  domain         TEXT,
  country        TEXT,
  sector         TEXT,
  contact_name   TEXT,
  contact_role   TEXT,
  email          TEXT,                 -- may be empty until found; sending needs it
  contact_url    TEXT,                 -- contact page when there is no email
  linkedin       TEXT,
  language       TEXT,
  subject        TEXT,
  body           TEXT,
  edited         INTEGER NOT NULL DEFAULT 0,       -- 1 once the draft was edited here; the radar no longer overwrites it
  score          REAL,
  priority       TEXT,                 -- high | review | watch | ...
  reason         TEXT,                 -- the signal, one line
  next_action    TEXT,
  source_url     TEXT,
  brief          TEXT,                 -- JSON: signal, assessment, sources, offer from the radar
  notes          TEXT,                 -- admin notes, never touched by imports
  status         TEXT NOT NULL DEFAULT 'new',      -- new | sent | failed | skipped | replied
  error          TEXT,
  provider_id    TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  last_seen      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  sent_at        TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS prospects_opp ON prospects(opportunity_id);
CREATE UNIQUE INDEX IF NOT EXISTS prospects_email ON prospects(email) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS prospects_status ON prospects(status);
CREATE INDEX IF NOT EXISTS prospects_domain ON prospects(domain);
CREATE INDEX IF NOT EXISTS prospects_batch ON prospects(last_batch_id);
CREATE INDEX IF NOT EXISTS prospects_sent_at ON prospects(sent_at);

-- One row per company per radar report, to follow how a score changes over time.
CREATE TABLE IF NOT EXISTS radar_history (
  report_id      TEXT NOT NULL,
  opportunity_id TEXT NOT NULL,
  score          REAL,
  priority       TEXT,
  signal         TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (report_id, opportunity_id)
);

-- Addresses that must never be emailed (unsubscribed, bounced, or added by hand)
CREATE TABLE IF NOT EXISTS suppression (
  email      TEXT PRIMARY KEY,
  reason     TEXT NOT NULL DEFAULT 'unsubscribed',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
