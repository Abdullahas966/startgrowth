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

-- V2: pipeline stages, scheduling, replies, sends, timeline, settings. All idempotent.
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS stage TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS stage_changed_at TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS email_grade TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS grade_manual INTEGER NOT NULL DEFAULT 0;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS track TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS track_manual INTEGER NOT NULL DEFAULT 0;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS timezone TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS tz_manual INTEGER NOT NULL DEFAULT 0;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS suggested_at TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS suggested_window TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS schedule_mode TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS schedule_note TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS scheduled_at TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS send_window TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS approved_at TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS original_subject TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS original_body TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS reply_category TEXT;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS replied_at TEXT;
UPDATE prospects SET stage = CASE status WHEN 'sent' THEN 'sent' WHEN 'replied' THEN 'replied' ELSE 'discovered' END WHERE stage IS NULL;
UPDATE prospects SET original_subject = subject, original_body = body WHERE original_subject IS NULL AND original_body IS NULL AND (subject IS NOT NULL OR body IS NOT NULL);
CREATE INDEX IF NOT EXISTS prospects_stage ON prospects(stage);
CREATE INDEX IF NOT EXISTS prospects_scheduled ON prospects(scheduled_at);

ALTER TABLE batches ADD COLUMN IF NOT EXISTS report_date TEXT;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS rows_duplicate INTEGER NOT NULL DEFAULT 0;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS rows_excluded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS rows_invalid INTEGER NOT NULL DEFAULT 0;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS summary TEXT;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS raw TEXT;
ALTER TABLE radar_history ADD COLUMN IF NOT EXISTS batch_id INTEGER;

-- Suppression entries block an email, a whole domain, or a company by name ("email" holds the value).
ALTER TABLE suppression ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'email';
ALTER TABLE suppression ADD COLUMN IF NOT EXISTS company TEXT;
ALTER TABLE suppression ADD COLUMN IF NOT EXISTS note TEXT;

-- Every message that actually went out, exactly as sent (tests are kept apart with is_test = 1).
CREATE TABLE IF NOT EXISTS sends (
  id            SERIAL PRIMARY KEY,
  prospect_id   INTEGER REFERENCES prospects(id) ON DELETE SET NULL,
  kind          TEXT NOT NULL DEFAULT 'initial',
  is_test       INTEGER NOT NULL DEFAULT 0,
  dry_run       INTEGER NOT NULL DEFAULT 0,
  to_email      TEXT,
  subject       TEXT,
  body_text     TEXT,
  body_html     TEXT,
  send_window   TEXT,
  local_tz      TEXT,
  local_time    TEXT,
  local_weekday INTEGER,
  provider_id   TEXT,
  via           TEXT,
  sent_at       TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);
CREATE INDEX IF NOT EXISTS sends_sent_at ON sends(sent_at);
CREATE INDEX IF NOT EXISTS sends_prospect ON sends(prospect_id);
INSERT INTO sends (prospect_id, kind, is_test, dry_run, to_email, subject, body_text, provider_id, via, sent_at)
  SELECT p.id, 'initial', 0, CASE WHEN p.provider_id LIKE 'dry-run-%' THEN 1 ELSE 0 END, p.email, p.subject, p.body, p.provider_id, 'manual', p.sent_at
  FROM prospects p WHERE p.status = 'sent' AND p.sent_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sends s WHERE s.prospect_id = p.id);

-- Replies are logged apart from the send status.
CREATE TABLE IF NOT EXISTS replies (
  id          SERIAL PRIMARY KEY,
  prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  category    TEXT NOT NULL,
  received_at TEXT NOT NULL,
  note        TEXT,
  actor       TEXT,
  created_at  TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);
CREATE INDEX IF NOT EXISTS replies_prospect ON replies(prospect_id);

-- Timeline: every stage change and action on an opportunity.
CREATE TABLE IF NOT EXISTS events (
  id          SERIAL PRIMARY KEY,
  prospect_id INTEGER REFERENCES prospects(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,
  from_stage  TEXT,
  to_stage    TEXT,
  detail      TEXT,
  actor       TEXT,
  created_at  TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);
CREATE INDEX IF NOT EXISTS events_prospect ON events(prospect_id);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  updated_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);
-- Road to 100 starts from the numbers confirmed before the dashboard (32 sent, 1 negative reply that asked to unsubscribe).
INSERT INTO settings (key, value) VALUES ('target', '100'), ('baseline_sent', '32'), ('baseline_replies', '1'), ('baseline_positive', '0'),
  ('baseline_negative', '1'), ('baseline_unsubscribe', '1'), ('paused', '0') ON CONFLICT (key) DO NOTHING;
-- Column asked not to be contacted again: the first suppressed company. Added once, so deleting it by hand sticks.
INSERT INTO suppression (email, kind, reason, company, note)
  SELECT 'column', 'company', 'unsubscribe', 'Column', 'Replied asking not to be contacted (before the dashboard).'
  WHERE NOT EXISTS (SELECT 1 FROM settings WHERE key = 'seed_column') ON CONFLICT (email) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('seed_column', '1') ON CONFLICT (key) DO NOTHING;
`;
