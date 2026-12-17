// Postgres schema, applied automatically on the first API request (every statement is idempotent).
// Kept as a JS module so the Vercel Function bundles it.
export const SCHEMA = `
-- Start Growth outreach: Postgres schema (Neon on Vercel).
-- Applied automatically on the first API request; every statement is idempotent.
-- Times are stored as ISO-8601 UTC text, e.g. 2026-12-17T06:00:00Z.

CREATE TABLE IF NOT EXISTS batches (
  id           SERIAL PRIMARY KEY,
  filename     TEXT,
  report_id    TEXT,
  source       TEXT NOT NULL DEFAULT 'upload',
  rows_total   INTEGER NOT NULL DEFAULT 0,
  rows_added   INTEGER NOT NULL DEFAULT 0,
  rows_updated INTEGER NOT NULL DEFAULT 0,
  rows_skipped INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS prospects (
  id             SERIAL PRIMARY KEY,
  opportunity_id TEXT NOT NULL,
  batch_id       INTEGER REFERENCES batches(id),
  last_batch_id  INTEGER REFERENCES batches(id),
  last_report_id TEXT,
  company        TEXT NOT NULL,
  website        TEXT,
  domain         TEXT,
  country        TEXT,
  sector         TEXT,
  contact_name   TEXT,
  contact_role   TEXT,
  email          TEXT,
  contact_url    TEXT,
  linkedin       TEXT,
  language       TEXT,
  subject        TEXT,
  body           TEXT,
  edited         INTEGER NOT NULL DEFAULT 0,
  score          DOUBLE PRECISION,
  priority       TEXT,
  reason         TEXT,
  next_action    TEXT,
  source_url     TEXT,
  brief          TEXT,
  notes          TEXT,
  status         TEXT NOT NULL DEFAULT 'new',
  error          TEXT,
  provider_id    TEXT,
  created_at     TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  updated_at     TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  last_seen      TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  sent_at        TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS prospects_opp ON prospects(opportunity_id);
CREATE UNIQUE INDEX IF NOT EXISTS prospects_email ON prospects(email) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS prospects_status ON prospects(status);
CREATE INDEX IF NOT EXISTS prospects_domain ON prospects(domain);
CREATE INDEX IF NOT EXISTS prospects_batch ON prospects(last_batch_id);
CREATE INDEX IF NOT EXISTS prospects_sent_at ON prospects(sent_at);

CREATE TABLE IF NOT EXISTS radar_history (
  report_id      TEXT NOT NULL,
  opportunity_id TEXT NOT NULL,
  score          DOUBLE PRECISION,
  priority       TEXT,
  signal         TEXT,
  created_at     TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  PRIMARY KEY (report_id, opportunity_id)
);

CREATE TABLE IF NOT EXISTS suppression (
  email      TEXT PRIMARY KEY,
  reason     TEXT NOT NULL DEFAULT 'unsubscribed',
  created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);
`;
