// Start Growth outreach admin: API, scheduled sending and unsubscribe pages.
// Runs as one Vercel Function (api/handler.js); the dashboard itself is static, in /admin.
import { getDb } from "./db.js";
import { gradeOf, trackOf, GRADES, TRACKS } from "./classify.js";
import {
  RIYADH, WINDOWS, checkSlot, nextSlot, parseSuggestion, zoneForCountry, isZone, zonedToUtc, localParts, localIso,
  windowOfMinutes, windowEnd, riyadhDay, iso,
} from "./schedule.js";

const NOW = `to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

const COOKIE = "sg_session";
const SESSION_DAYS = 14;
const MAX_IMPORT_ROWS = 1000;

// Pipeline stages, in order. "sending" is internal: a scheduled message that the scheduler has picked up.
export const STAGES = ["discovered", "approved", "scheduled", "sent", "replied", "meeting", "proposal", "won", "dnc"];
const SET_BY_HAND = ["discovered", "replied", "meeting", "proposal", "won", "dnc"];
export const REPLY_CATEGORIES = ["interested", "not_now", "not_interested", "referral", "auto_reply", "unsubscribe", "bounced"];
const HUMAN_REPLY = ["interested", "not_now", "not_interested", "referral", "unsubscribe"];
const POSITIVE = ["interested", "referral"];
const NEGATIVE = ["not_interested", "unsubscribe"];
const SETTING_KEYS = ["paused", "daily_limit", "target", "baseline_sent", "baseline_replies", "baseline_positive", "baseline_negative", "baseline_unsubscribe"];

export async function handle(request, env, path) {
  const url = new URL(request.url);
  const pathname = path || url.pathname;
  try {
    // Without FROM_EMAIL / REPLY_TO, send from the SMTP mailbox itself (Zoho rejects other senders).
    const mailbox = (env.SMTP_USER || "").trim() || "growth@startstudio.sa";
    env = {
      FROM_EMAIL: `Start Growth <${mailbox}>`,
      REPLY_TO: mailbox,
      ...env,
      DB: await getDb(env),
    };
    if (pathname.startsWith("/u/")) return await unsubscribeRoute(request, env, url, pathname);
    if (pathname.startsWith("/api/")) return await apiRoute(request, env, url, pathname);
    return json({ error: "not_found" }, 404);
  } catch (err) {
    console.error(err);
    return json({ error: "server_error", message: String((err && err.message) || err) }, 500);
  }
}

/* ------------------------------------------------------------------ API */

async function apiRoute(request, env, url, pathname) {
  const path = pathname.replace(/\/+$/, "");
  const method = request.method;
  const origin = env.PUBLIC_URL ? env.PUBLIC_URL.replace(/\/+$/, "") : url.origin;

  if (path === "/api/login" && method === "POST") return login(request, env);
  if (path === "/api/logout" && method === "POST") return logout();
  if (path === "/api/session" && method === "GET") {
    const who = await isAuthed(request, env);
    return json({ authed: !!who, email: who || null });
  }

  // The scheduler (GitHub Actions or Vercel Cron) calls this with "Authorization: Bearer CRON_SECRET".
  if (path === "/api/cron/send" && (method === "GET" || method === "POST")) {
    if (!(await secretAuthed(request, env, env.CRON_SECRET))) return json({ error: "unauthorized" }, 401);
    env.ACTOR = "scheduler";
    return json(await runScheduled(env, origin, 8, "auto"));
  }

  // Automated imports may use a bearer token instead of the session cookie.
  const bearerOk = path === "/api/import" && method === "POST" && await secretAuthed(request, env, env.IMPORT_TOKEN);
  if (bearerOk) env.ACTOR = "import-api";
  else {
    const who = await isAuthed(request, env);
    if (!who) return json({ error: "unauthorized" }, 401);
    if (method !== "GET" && !sameOrigin(request, url)) return json({ error: "bad_origin" }, 403);
    env.ACTOR = who;
  }

  if (path === "/api/stats" && method === "GET") return stats(env);
  if (path === "/api/facets" && method === "GET") return facets(env);
  if (path === "/api/prospects" && method === "GET") return listProspects(env, url);
  if (path === "/api/import" && method === "POST") return importRows(request, env, bearerOk ? "api" : "upload");
  if (path === "/api/batches" && method === "GET") return listBatches(env);
  if (path === "/api/export.csv" && method === "GET") return exportCsv(env, url);
  if (path === "/api/suppression" && method === "GET") return listSuppression(env);
  if (path === "/api/suppression" && method === "POST") return addSuppression(request, env);
  if (path === "/api/settings" && method === "GET") return json({ settings: await getSettings(env) });
  if (path === "/api/settings" && method === "POST") return saveSettings(request, env);
  if (path === "/api/campaign" && method === "GET") return campaign(env);
  if (path === "/api/bulk" && method === "POST") return bulk(request, env, origin);
  if (path === "/api/schedule/run" && method === "POST") return json(await runScheduled(env, origin, 8, "manual"));

  let m;
  if ((m = path.match(/^\/api\/batches\/(\d+)$/)) && method === "GET") return batchDetail(env, Number(m[1]));
  if ((m = path.match(/^\/api\/suppression\/(.+)$/)) && method === "DELETE") {
    // Removing an entry never re-opens contact by itself: companies already marked "do not contact" stay so.
    await env.DB.prepare("DELETE FROM suppression WHERE email = ?").bind(decodeURIComponent(m[1]).toLowerCase()).run();
    return json({ ok: true });
  }
  if ((m = path.match(/^\/api\/replies\/(\d+)$/)) && method === "DELETE") return deleteReply(env, Number(m[1]));
  if ((m = path.match(/^\/api\/prospects\/(\d+)\/([a-z_]+)$/))) {
    const id = Number(m[1]), action = m[2];
    if (action === "send" && method === "POST") return sendNow(env, origin, id);
    if (action === "test" && method === "POST") return sendTest(env, origin, id);
    if (action === "approve" && method === "POST") return single(env, id, (p, ctx) => approve(env, p, ctx));
    if (action === "unapprove" && method === "POST") return single(env, id, (p) => unapprove(env, p, "unapproved"));
    if (action === "schedule" && method === "POST") {
      const body = await readJson(request);
      return single(env, id, (p, ctx) => schedule(env, p, ctx, body));
    }
    if (action === "schedule" && method === "DELETE") return single(env, id, (p) => cancelSchedule(env, p));
    if (action === "preview" && method === "GET") return preview(env, origin, id);
    if (action === "timeline" && method === "GET") return timeline(env, id);
    if (action === "replies" && method === "POST") return logReply(request, env, id);
  }
  if ((m = path.match(/^\/api\/prospects\/(\d+)$/))) {
    const id = Number(m[1]);
    if (method === "GET") {
      const p = await getProspect(env, id);
      return p ? json({ prospect: p }) : json({ error: "not_found" }, 404);
    }
    if (method === "PATCH") return updateProspect(request, env, id);
    if (method === "DELETE") {
      await env.DB.prepare("DELETE FROM prospects WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }
  }
  return json({ error: "not_found" }, 404);
}

/* --------------------------------------------------------------- Auth */

// Admins: ADMIN_EMAIL + ADMIN_PASSWORD, and optionally more in ADMIN_USERS as "email:password,email:password".
function admins(env) {
  const list = [];
  if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD) list.push([env.ADMIN_EMAIL, env.ADMIN_PASSWORD]);
  for (const pair of String(env.ADMIN_USERS || "").split(",")) {
    const i = pair.indexOf(":");
    if (i > 0) list.push([pair.slice(0, i), pair.slice(i + 1)]);
  }
  return list.map(([e, p]) => [e.trim().toLowerCase(), p.trim()]).filter(([e, p]) => e && p);
}

async function login(request, env) {
  const users = admins(env);
  if (!users.length || !env.SESSION_SECRET) return json({ error: "not_configured" }, 500);
  const { email = "", password = "" } = await readJson(request);
  const e = String(email).trim().toLowerCase();
  let ok = false;
  for (const [ue, up] of users) {
    // Check every entry, so the time taken does not reveal which emails exist.
    const match = (await safeEqual(e, ue, env.SESSION_SECRET)) & (await safeEqual(String(password), up, env.SESSION_SECRET));
    ok = ok || !!match;
  }
  if (!ok) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return json({ error: "wrong_password" }, 401);
  }
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const who = b64url(e);
  const token = `${who}.${exp}.${await hmac(env.SESSION_SECRET, `session:${who}:${exp}`)}`;
  return json({ ok: true }, 200, {
    "Set-Cookie": `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`,
  });
}

function logout() {
  return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` });
}

async function isAuthed(request, env) {
  if (!env.SESSION_SECRET) return false;
  const cookie = request.headers.get("Cookie") || "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return false;
  const [who, exp, sig] = m[1].split(".");
  if (!who || !exp || !sig || Number(exp) < Date.now()) return false;
  if (!(await safeEqual(sig, await hmac(env.SESSION_SECRET, `session:${who}:${exp}`), env.SESSION_SECRET))) return false;
  // A session ends as soon as its email is removed from the admin list.
  let email = "";
  try { email = fromB64url(who); } catch { return false; }
  return admins(env).some(([e]) => e === email) ? email : false;
}

async function secretAuthed(request, env, secret) {
  if (!secret) return false;
  const h = request.headers.get("Authorization") || "";
  if (!h.startsWith("Bearer ")) return false;
  return safeEqual(h.slice(7), secret, env.SESSION_SECRET || secret);
}

function sameOrigin(request, url) {
  const origin = request.headers.get("Origin");
  return !origin || origin === url.origin;
}

/* ------------------------------------------------------- File reading */

// Two formats are accepted:
//  1. The Start Growth radar report (JSON object with "opportunities"), read as is.
//  2. A flat list of rows (CSV or JSON array). Header names are matched loosely,
//     after lowercasing and removing spaces, "_" and "-".
const FIELDS = {
  opportunity_id: ["opportunityid", "id", "key"],
  company: ["company", "companyname", "organization", "organisation", "name", "الشركة", "اسمالشركة", "الجهة"],
  website: ["website", "url", "site", "web", "homepage", "الموقع", "الموقعالإلكتروني"],
  country: ["country", "countrycode", "hq", "headquarters", "الدولة", "البلد"],
  sector: ["sector", "industry", "vertical", "القطاع", "المجال"],
  contact_name: ["contactname", "contact", "person", "fullname", "recipientname", "اسمالمسؤول", "المسؤول", "جهةالاتصال"],
  contact_role: ["contactrole", "role", "title", "jobtitle", "position", "المنصب", "الوظيفة"],
  email: ["email", "contactemail", "emailaddress", "mail", "recipient", "to", "البريد", "الإيميل", "الايميل", "البريدالإلكتروني"],
  contact_url: ["contacturl", "channelurl", "contactpage", "صفحةالتواصل"],
  linkedin: ["linkedin", "linkedinurl", "لينكدإن"],
  language: ["language", "lang", "اللغة"],
  subject: ["subject", "emailsubject", "subjectline", "draftsubject", "الموضوع", "عنوانالرسالة"],
  body: ["body", "message", "emailbody", "draftbody", "text", "content", "الرسالة", "نصالرسالة"],
  score: ["score", "fitscore", "rating", "التقييم"],
  priority: ["priority", "tier", "الأولوية"],
  reason: ["reason", "why", "whynow", "rationale", "signal", "trigger", "السبب"],
  next_action: ["nextaction", "recommendation", "الخطوةالتالية"],
  source_url: ["source", "sourceurl", "evidence", "link", "المصدر"],
  grade_explicit: ["emailgrade", "emailquality", "grade", "جودةالإيميل", "تصنيفالإيميل"],
  track_explicit: ["expansiontrack", "track", "المسار", "مسارالتوسع"],
  timezone_explicit: ["timezone", "tz", "المنطقةالزمنية"],
  send_at: ["sendat", "suggestedsendat", "scheduledat", "sendtime", "موعدالإرسال"],
  send_window_explicit: ["sendwindow", "testwindow", "نافذةالإرسال"],
};
const KEY_MAP = (() => {
  const map = {};
  for (const [field, aliases] of Object.entries(FIELDS)) for (const a of aliases) if (!(a in map)) map[a] = field;
  return map;
})();
const normKey = (k) => String(k).toLowerCase().replace(/[\s_\-.]+/g, "");
const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i;
const str = (v) => (v == null ? "" : String(v).trim());

function cleanEmail(v) {
  const s = str(v);
  if (!s) return "";
  const m = s.match(/[^\s<>()"',;:]+@[^\s<>()"',;]+\.[a-z]{2,}/i);
  return m ? m[0].toLowerCase() : s.toLowerCase();
}
function humanize(v) {
  const s = str(v);
  return /^[a-z0-9_]+$/.test(s) ? s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : s;
}
function finish(out) {
  for (const k of Object.keys(out)) if (out[k] === "" || out[k] === undefined) delete out[k];
  if (out.email) out.email = cleanEmail(out.email);
  if (out.website && !/^https?:\/\//i.test(out.website)) out.website = "https://" + out.website;
  out.domain = out.domain || domainOf(out.website) || (out.email ? out.email.split("@")[1] : "");
  if (out.score != null) {
    const n = parseFloat(out.score);
    out.score = Number.isFinite(n) ? n : null;
  }
  if (out.body) out.body = out.body.replace(/\r\n/g, "\n").replace(/\\n/g, "\n").trim();
  if (out.priority) out.priority = out.priority.toLowerCase();
  return out;
}

function domainOf(website) {
  if (!website) return "";
  try { return new URL(website).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; }
}

// One radar opportunity -> one prospect row.
export function fromRadar(o, report) {
  const c = o.company || {}, s = o.signal || {}, a = o.assessment || {}, ct = o.contact || {}, r = o.recommendation || {};
  const en = !!(r.draft_subject_en || r.draft_body_en);
  const sources = Array.isArray(s.sources) ? s.sources : [];
  const offer = (report.offers || []).find((x) => x && x.offer_id === r.offer_id) || null;
  const row = finish({
    opportunity_id: str(o.opportunity_id),
    company: str(c.name),
    website: str(c.website),
    domain: str(c.domain).toLowerCase(),
    country: str(c.country_code || c.country),
    sector: humanize(c.sector),
    contact_name: str(ct.name),
    contact_role: str(ct.role_en || ct.role_ar || ct.role),
    email: str(ct.email),
    contact_url: str(ct.channel_url || ct.url),
    linkedin: str(ct.linkedin_url || ct.linkedin),
    language: en ? "en" : (r.draft_subject_ar || r.draft_body_ar) ? "ar" : "",
    subject: str(r.draft_subject_en || r.draft_subject_ar || r.draft_subject),
    body: str(r.draft_body_en || r.draft_body_ar || r.draft_body),
    score: a.score,
    priority: str(a.priority),
    reason: str(s.title_ar || s.title_en || s.title),
    next_action: str(r.next_action_ar || r.next_action_en || r.next_action),
    source_url: str(sources[0] && sources[0].url),
    grade_explicit: str(ct.email_grade || ct.email_quality || o.email_grade || a.email_grade),
    track_explicit: str(o.expansion_track || c.expansion_track || a.expansion_track || o.track),
    timezone_explicit: str(ct.timezone || c.timezone || r.timezone),
    send_at: str(r.send_at || r.suggested_send_at || r.scheduled_at || r.send_at_utc),
    send_window_explicit: str(r.send_window || r.test_window),
  });
  if (!row.opportunity_id && row.domain) row.opportunity_id = `${str(report.market || "sa").toLowerCase()}:${row.domain}`;
  row.brief = JSON.stringify({
    report_id: report.report_id || null,
    report_date: report.report_date || null,
    product_ar: c.product_ar || null,
    signal: s,
    assessment: a,
    offer,
  });
  return row;
}

export function normalizeRow(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw || {})) {
    const field = KEY_MAP[normKey(k)];
    if (!field || out[field]) continue;
    const val = str(v);
    if (val) out[field] = val;
  }
  finish(out);
  if (!out.opportunity_id && out.email) out.opportunity_id = "email:" + out.email;
  return out;
}

function validate(row, radar) {
  const errors = [];
  if (!row.company) errors.push("company");
  if (row.email && !EMAIL_RE.test(row.email)) errors.push("email");
  if (radar) {
    if (!row.opportunity_id) errors.push("opportunity_id");
  } else {
    // A flat file has no other key, so it needs the email and the message.
    if (!row.email) errors.push("email");
    if (!row.subject) errors.push("subject");
    if (!row.body) errors.push("body");
  }
  return [...new Set(errors)];
}

// Accepts { report }, { rows }, a radar report object, or a bare array.
export function extractRows(payload) {
  const p = payload || {};
  const report = p.report || (Array.isArray(p.opportunities) ? p : null) ||
    (p.rows && !Array.isArray(p.rows) && Array.isArray(p.rows.opportunities) ? p.rows : null);
  if (report) {
    return {
      radar: true,
      meta: {
        report_id: report.report_id || null,
        report_date: report.report_date || null,
        schema_version: report.schema_version || null,
        summary: report.summary || null,
      },
      rows: report.opportunities.map((o) => fromRadar(o, report)),
      report,
    };
  }
  const list = Array.isArray(p) ? p : Array.isArray(p.rows) ? p.rows : null;
  if (!list) return null;
  return { radar: false, meta: {}, rows: list.map(normalizeRow) };
}

/* ------------------------------------------------------------ Import */

async function importRows(request, env, source) {
  const payload = await readJson(request);
  const parsed = extractRows(payload);
  if (!parsed) return json({ error: "rows_missing" }, 400);
  const { radar, meta, rows, report: rawReport } = parsed;
  if (rows.length > MAX_IMPORT_ROWS) return json({ error: "too_many_rows", max: MAX_IMPORT_ROWS }, 400);
  const dry = !!payload.dry;

  const [existing, blocked] = await Promise.all([
    env.DB.prepare("SELECT id, opportunity_id, email, domain, company, country, contact_role, status, stage FROM prospects").all(),
    loadSuppression(env),
  ]);
  const byKey = new Map(), byEmail = new Map(), byDomain = new Map();
  const sentDomains = new Set();
  for (const r of existing.results) {
    byKey.set(r.opportunity_id, r);
    if (r.email) byEmail.set(r.email, r);
    if (r.domain && !byDomain.has(r.domain)) byDomain.set(r.domain, r);
    if (r.status === "sent" && r.domain) sentDomains.add(r.domain);
  }

  const report = [];
  const inserts = [], updates = [];
  const seenKeys = new Set(), seenEmails = new Set(), seenDomains = new Set();
  rows.forEach((row, i) => {
    const errors = validate(row, radar);
    const notes = [];
    let state, target = null;
    if (errors.length) state = "invalid";
    else if (seenKeys.has(row.opportunity_id) || (row.domain && seenDomains.has(row.domain)) || (row.email && seenEmails.has(row.email))) {
      state = "duplicate"; notes.push("in_file");
    } else {
      target = byKey.get(row.opportunity_id) || (row.domain && byDomain.get(row.domain)) || (row.email && byEmail.get(row.email)) || null;
      const hit = blocked(row) || (target && blocked(target));
      if (hit) { state = "excluded"; notes.push("suppressed_" + hit.kind); }
      else if (target && target.stage === "dnc") { state = "excluded"; notes.push("dnc"); }
      else if (target) {
        // A flat file without fresh radar data has nothing to refresh: treat as a duplicate.
        state = radar ? "update" : "duplicate";
        if (target.opportunity_id !== row.opportunity_id) notes.push("same_domain");
        if (row.email && target.email !== row.email && byEmail.has(row.email)) delete row.email; // address belongs to another company
        if (state === "update") notes.push("stage_" + target.stage);
      } else {
        state = "add";
        if (row.email && byEmail.has(row.email)) state = "duplicate";
      }
    }
    if (state === "add" || state === "update") {
      derive(row, target, meta);
      if (!row.email && !(target && target.email)) notes.push("no_email");
      if (row.domain && sentDomains.has(row.domain) && !(target && target.status === "sent")) notes.push("domain_contacted");
      if (row.schedule_mode === "manual") notes.push("manual_schedule");
    }
    seenKeys.add(row.opportunity_id);
    if (row.domain) seenDomains.add(row.domain);
    if (row.email) seenEmails.add(row.email);
    if (state === "add") inserts.push(row);
    if (state === "update") updates.push({ id: target.id, row });
    const { brief, ...shown } = row;
    report.push({ line: i + 1, state, errors, notes, row: shown });
  });

  const count = (s) => report.filter((r) => r.state === s).length;
  const kept = report.filter((r) => r.state === "add" || r.state === "update");
  const summary = {
    total: rows.length, new: inserts.length, updated: updates.length,
    duplicate: count("duplicate"), excluded: count("excluded"), invalid: count("invalid"),
    no_email: kept.filter((r) => r.notes.includes("no_email")).length,
    suggested: kept.filter((r) => r.row.schedule_mode === "suggested").length,
    manual_schedule: kept.filter((r) => r.notes.includes("manual_schedule")).length,
  };
  if (dry) return json({ dry: true, radar, meta, summary, report });

  let raw = null;
  if (rawReport) { raw = JSON.stringify(rawReport); if (raw.length > 2e6) raw = null; }
  const batch = await env.DB.prepare(`INSERT INTO batches (filename, report_id, report_date, source, rows_total, rows_added, rows_updated, rows_skipped,
      rows_duplicate, rows_excluded, rows_invalid, summary, raw)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(
    str(payload.filename).slice(0, 200) || null, meta.report_id, meta.report_date, source, rows.length,
    inserts.length, updates.length, rows.length - inserts.length - updates.length,
    summary.duplicate, summary.excluded, summary.invalid, JSON.stringify({ ...summary, report_summary: meta.summary || null }), raw).first();

  const ins = env.DB.prepare(`INSERT INTO prospects
    (opportunity_id, batch_id, last_batch_id, last_report_id, company, website, domain, country, sector, contact_name, contact_role,
     email, contact_url, linkedin, language, subject, body, original_subject, original_body, score, priority, reason, next_action, source_url, brief,
     email_grade, track, timezone, suggested_at, suggested_window, schedule_mode, schedule_note, stage, stage_changed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'discovered', ${NOW})
    ON CONFLICT DO NOTHING RETURNING id`);
  // Radar fields and the score are refreshed. Admin fields are kept: stage, notes, an edited draft, a typed-in email,
  // a grade set by hand, replies and send history. The draft and suggested time only change before approval.
  const fresh = "edited = 0 AND stage = 'discovered'";
  const upd = env.DB.prepare(`UPDATE prospects SET
      last_batch_id = ?, last_report_id = ?, last_seen = ${NOW},
      company = ?, website = COALESCE(?, website), domain = COALESCE(?, domain), country = COALESCE(?, country),
      sector = COALESCE(?, sector), contact_name = COALESCE(?, contact_name), contact_role = COALESCE(?, contact_role),
      email = COALESCE(email, ?), contact_url = COALESCE(?, contact_url), linkedin = COALESCE(?, linkedin),
      score = ?, priority = ?, reason = ?, next_action = ?, source_url = COALESCE(?, source_url), brief = COALESCE(?, brief),
      language = CASE WHEN ${fresh} THEN COALESCE(?, language) ELSE language END,
      subject = CASE WHEN ${fresh} THEN COALESCE(?, subject) ELSE subject END,
      body = CASE WHEN ${fresh} THEN COALESCE(?, body) ELSE body END,
      original_subject = CASE WHEN ${fresh} THEN COALESCE(?, original_subject) ELSE original_subject END,
      original_body = CASE WHEN ${fresh} THEN COALESCE(?, original_body) ELSE original_body END,
      email_grade = CASE WHEN grade_manual = 1 THEN email_grade ELSE ? END,
      track = CASE WHEN track_manual = 1 THEN track ELSE COALESCE(?, track) END,
      timezone = CASE WHEN tz_manual = 1 THEN timezone ELSE COALESCE(?, timezone) END,
      suggested_at = CASE WHEN stage = 'discovered' THEN ? ELSE suggested_at END,
      suggested_window = CASE WHEN stage = 'discovered' THEN ? ELSE suggested_window END,
      schedule_mode = CASE WHEN stage = 'discovered' THEN ? ELSE schedule_mode END,
      schedule_note = CASE WHEN stage = 'discovered' THEN ? ELSE schedule_note END,
      updated_at = ${NOW}
    WHERE id = ?`);
  const hist = env.DB.prepare(`INSERT INTO radar_history (report_id, opportunity_id, score, priority, signal, batch_id) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (report_id, opportunity_id) DO UPDATE SET score = EXCLUDED.score, priority = EXCLUDED.priority, signal = EXCLUDED.signal, batch_id = EXCLUDED.batch_id`);
  const n = (v) => (v === undefined || v === "" ? null : v);
  const ops = [];
  for (const { id, row: r } of updates) {
    ops.push(upd.bind(batch.id, meta.report_id, r.company, n(r.website), n(r.domain), n(r.country), n(r.sector),
      n(r.contact_name), n(r.contact_role), n(r.email), n(r.contact_url), n(r.linkedin),
      n(r.score), n(r.priority), n(r.reason), n(r.next_action), n(r.source_url), n(r.brief),
      n(r.language), n(r.subject), n(r.body), n(r.subject), n(r.body),
      n(r.email_grade), n(r.track), n(r.timezone), n(r.suggested_at), n(r.suggested_window), n(r.schedule_mode), n(r.schedule_note), id));
    ops.push(eventStmt(env, id, "radar_update", null, null, `${meta.report_id || payload.filename || "file"} · score ${r.score ?? "—"}`));
  }
  if (meta.report_id) {
    for (const r of [...inserts, ...updates.map((u) => u.row)]) ops.push(hist.bind(meta.report_id, r.opportunity_id, n(r.score), n(r.priority), n(r.reason), batch.id));
  }
  for (let i = 0; i < ops.length; i += 50) await env.DB.batch(ops.slice(i, i + 50));
  // Inserts one by one, to log each new opportunity on its timeline.
  for (const r of inserts) {
    const row = await ins.bind(r.opportunity_id, batch.id, batch.id, meta.report_id, r.company, n(r.website), n(r.domain), n(r.country), n(r.sector),
      n(r.contact_name), n(r.contact_role), n(r.email), n(r.contact_url), n(r.linkedin), n(r.language), n(r.subject), n(r.body), n(r.subject), n(r.body),
      n(r.score), n(r.priority), n(r.reason), n(r.next_action), n(r.source_url), n(r.brief),
      n(r.email_grade), n(r.track), n(r.timezone), n(r.suggested_at), n(r.suggested_window), n(r.schedule_mode), n(r.schedule_note)).first();
    if (row) await eventStmt(env, row.id, "discovered", null, "discovered", meta.report_id || payload.filename || "file").run();
  }

  return json({ ok: true, batch_id: batch.id, radar, meta, summary, report: report.filter((r) => r.state !== "add") });
}

// Grade, track, time zone and the suggested send time, worked out on import.
function derive(row, target, meta) {
  const email = row.email || (target && target.email) || "";
  const country = row.country || (target && target.country) || "";
  row.email_grade = gradeOf({ email, role: row.contact_role || (target && target.contact_role), priority: row.priority, explicit: row.grade_explicit });
  row.track = trackOf({ country, explicit: row.track_explicit });
  const zone = isZone(row.timezone_explicit) ? { tz: row.timezone_explicit, certain: true } : zoneForCountry(country);
  let sug = parseSuggestion([row.send_window_explicit, row.next_action].filter(Boolean).join(" / "),
    { cc: country, tz: zone.certain ? zone.tz : null, refDate: meta.report_date });
  if (row.send_at) {
    const s = String(row.send_at).trim();
    let utc = null;
    if (/(z|[+-]\d{2}:?\d{2})$/i.test(s)) utc = new Date(s);
    else {
      const mm = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
      if (mm && zone.tz) utc = zonedToUtc(+mm[1], +mm[2], +mm[3], +mm[4], +mm[5], zone.tz);
    }
    if (utc && !isNaN(utc)) {
      const p = localParts(utc, zone.tz || RIYADH);
      sug = { status: "ok", utc: iso(utc), tz: zone.tz, tzCertain: zone.certain, window: windowOfMinutes(p.h * 60 + p.mi) || sug.window, source: "send_at" };
    }
  }
  // A country with several time zones (US, Canada, Australia...) is left without one until it is known.
  row.timezone = (sug.status === "ok" && sug.tzCertain && sug.tz) || (zone.certain ? zone.tz : null);
  if (sug.status === "ok" && sug.tzCertain) {
    row.suggested_at = sug.utc; row.suggested_window = sug.window || null; row.schedule_mode = "suggested"; row.schedule_note = null;
  } else {
    row.suggested_at = sug.status === "ok" ? sug.utc : null;
    row.suggested_window = sug.window || null;
    row.schedule_mode = "manual";
    row.schedule_note = sug.status === "ok" ? "no_timezone" : sug.reason || "no_time";
  }
  if (!row.timezone && row.suggested_at) row.schedule_note = "no_timezone";
}

/* --------------------------------------------------------- Suppression */

const normName = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, "");
const parentDomains = (d) => { const p = String(d || "").toLowerCase().split("."); const out = []; for (let i = 0; i < p.length - 1; i++) out.push(p.slice(i).join(".")); return out; };

function makeMatcher(list) {
  const emails = new Map(), domains = new Map(), names = new Map();
  for (const e of list) {
    const kind = e.kind || "email";
    if (kind === "domain") domains.set(e.email, e);
    else if (kind === "company") names.set(e.email, e);
    else emails.set(e.email, e);
  }
  // Returns the suppression entry that blocks this prospect or row, or null.
  return (p) => {
    const email = String(p.email || "").toLowerCase();
    if (email && emails.has(email)) return { kind: "email", ...emails.get(email) };
    for (const d of [...parentDomains(p.domain), ...parentDomains(email.split("@")[1])]) if (domains.has(d)) return { kind: "domain", ...domains.get(d) };
    const nm = normName(p.company);
    if (nm && names.has(nm)) return { kind: "company", ...names.get(nm) };
    return null;
  };
}

async function loadSuppression(env) {
  const { results } = await env.DB.prepare("SELECT email, kind, reason, company FROM suppression").all();
  return makeMatcher(results);
}

// Marks every matching opportunity "do not contact" and cancels anything scheduled for it.
async function applySuppression(env, entry, { onlyId = null } = {}) {
  const match = makeMatcher([entry]);
  const { results } = await env.DB.prepare(`SELECT id, email, domain, company, stage, status FROM prospects WHERE stage <> 'dnc'${onlyId ? " AND id = ?" : ""}`)
    .bind(...(onlyId ? [onlyId] : [])).all();
  const hits = results.filter((p) => match(p));
  const why = `suppressed: ${entry.reason || "manual"}`;
  const ops = [];
  for (const p of hits) {
    ops.push(env.DB.prepare(`UPDATE prospects SET stage = 'dnc', scheduled_at = NULL, send_window = NULL,
        status = CASE WHEN status = 'sent' THEN status ELSE 'skipped' END, error = ?, stage_changed_at = ${NOW}, updated_at = ${NOW} WHERE id = ?`).bind(why, p.id));
    ops.push(eventStmt(env, p.id, "suppressed", p.stage, "dnc", `${entry.kind || "email"}: ${entry.company || entry.email} · ${entry.reason || "manual"}`));
  }
  for (let i = 0; i < ops.length; i += 50) await env.DB.batch(ops.slice(i, i + 50));
  return hits.length;
}

// Value typed in the suppression form -> { kind, value }.
export function suppressionValue(input, kind) {
  let v = String(input || "").trim().toLowerCase();
  if (!v) return null;
  if (!kind) kind = v.includes("@") ? "email" : /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(v.replace(/^https?:\/\//, "").replace(/^www\./, "")) ? "domain" : "company";
  if (kind === "email") { v = cleanEmail(v); return EMAIL_RE.test(v) ? { kind, value: v } : null; }
  if (kind === "domain") {
    v = v.replace(/^[^@]*@/, "").replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) ? { kind, value: v } : null;
  }
  const nm = normName(input);
  return nm ? { kind: "company", value: nm } : null;
}

async function listSuppression(env) {
  const { results } = await env.DB.prepare("SELECT * FROM suppression ORDER BY created_at DESC LIMIT 2000").all();
  return json({ suppression: results.map((r) => ({ ...r, kind: r.kind || "email", value: r.email })) });
}

async function addSuppression(request, env) {
  const body = await readJson(request);
  const sv = suppressionValue(body.value ?? body.email, body.kind);
  if (!sv) return json({ error: "bad_value" }, 400);
  const reason = String(body.reason || "manual").slice(0, 60);
  const company = str(body.company).slice(0, 120) || (sv.kind === "company" ? str(body.value) : null);
  const note = str(body.note).slice(0, 500) || null;
  await env.DB.prepare(`INSERT INTO suppression (email, kind, reason, company, note) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (email) DO UPDATE SET kind = EXCLUDED.kind, reason = EXCLUDED.reason, company = COALESCE(EXCLUDED.company, suppression.company), note = COALESCE(EXCLUDED.note, suppression.note)`)
    .bind(sv.value, sv.kind, reason, company, note).run();
  const affected = await applySuppression(env, { email: sv.value, kind: sv.kind, reason, company });
  return json({ ok: true, kind: sv.kind, value: sv.value, affected });
}

/* ----------------------------------------------------------- Settings */

async function getSettings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings").all();
  const s = Object.fromEntries(results.map((r) => [r.key, r.value]));
  const num = (k, d) => { const v = parseFloat(s[k]); return Number.isFinite(v) ? v : d; };
  return {
    paused: s.paused === "1",
    daily_limit: num("daily_limit", null) || envLimit(env),
    daily_limit_source: s.daily_limit ? "dashboard" : env.DAILY_LIMIT ? "env" : "default",
    target: num("target", 100),
    baseline_sent: num("baseline_sent", 0), baseline_replies: num("baseline_replies", 0), baseline_positive: num("baseline_positive", 0),
    baseline_negative: num("baseline_negative", 0), baseline_unsubscribe: num("baseline_unsubscribe", 0),
    last_run: s.last_run || null, last_run_result: s.last_run_result || null, last_auto_run: s.last_auto_run || null,
  };
}

async function setSetting(env, key, value) {
  await env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ${NOW})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`).bind(key, value == null ? null : String(value)).run();
}

async function saveSettings(request, env) {
  const body = await readJson(request);
  for (const k of SETTING_KEYS) {
    if (!(k in body)) continue;
    if (k === "paused") { await setSetting(env, k, body[k] ? "1" : "0"); continue; }
    if (k === "daily_limit" && (body[k] === null || body[k] === "")) { await env.DB.prepare("DELETE FROM settings WHERE key = 'daily_limit'").run(); continue; }
    const v = Number(body[k]);
    if (!Number.isFinite(v) || v < 0 || v > 100000) return json({ error: "bad_value", field: k }, 400);
    if (k === "daily_limit" && v < 1) return json({ error: "bad_value", field: k }, 400);
    await setSetting(env, k, v);
  }
  return json({ settings: await getSettings(env) });
}

/* ----------------------------------------------------------- Prospects */

async function getProspect(env, id) {
  return env.DB.prepare("SELECT * FROM prospects WHERE id = ?").bind(id).first();
}

function eventStmt(env, pid, type, from, to, detail) {
  return env.DB.prepare("INSERT INTO events (prospect_id, type, from_stage, to_stage, detail, actor) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(pid, type, from || null, to || null, detail == null ? null : String(detail).slice(0, 500), env.ACTOR || "system");
}

const LIST_ORDER = {
  default: `CASE WHEN p.email IS NULL THEN 1 ELSE 0 END,
    CASE p.priority WHEN 'high' THEN 0 WHEN 'review' THEN 1 WHEN 'watch' THEN 2 ELSE 3 END, COALESCE(p.score, -1) DESC, p.id DESC`,
  score: "COALESCE(p.score, -1) DESC, p.id DESC",
  newest: "p.id DESC",
  scheduled: "p.scheduled_at ASC NULLS LAST, p.id",
  sent: "p.sent_at DESC NULLS LAST, p.id DESC",
  updated: "p.stage_changed_at DESC NULLS LAST, p.id DESC",
};

async function listProspects(env, url) {
  const q = url.searchParams;
  const where = [];
  const args = [];
  const stage = q.get("stage");
  if (stage === "manual") where.push("p.stage = 'approved' AND p.scheduled_at IS NULL");
  else if (stage === "ready") where.push("p.stage = 'discovered' AND p.email IS NOT NULL AND p.subject IS NOT NULL AND p.body IS NOT NULL");
  else if (stage === "pipeline") where.push("p.stage IN ('replied','meeting','proposal','won')");
  else if (stage === "scheduled") where.push("p.stage IN ('scheduled','sending')");
  else if (stage && stage !== "all") { where.push("p.stage = ?"); args.push(stage); }
  for (const [param, col] of [["sector", "sector"], ["country", "country"], ["grade", "email_grade"], ["track", "track"], ["priority", "priority"], ["reply", "reply_category"]]) {
    const v = q.get(param);
    if (v) { where.push(`p.${col} = ?`); args.push(v); }
  }
  const batch = q.get("batch");
  if (batch) { where.push("p.last_batch_id = ?"); args.push(Number(batch)); }
  const minScore = parseFloat(q.get("min_score"));
  if (Number.isFinite(minScore)) { where.push("p.score >= ?"); args.push(minScore); }
  const search = (q.get("q") || "").trim();
  if (search) {
    where.push("(p.company ILIKE ? OR p.email ILIKE ? OR p.contact_name ILIKE ? OR p.sector ILIKE ? OR p.country ILIKE ? OR p.domain ILIKE ?)");
    const like = `%${search}%`;
    args.push(like, like, like, like, like, like);
  }
  const order = LIST_ORDER[q.get("sort")] || (stage === "scheduled" ? LIST_ORDER.scheduled : stage === "sent" ? LIST_ORDER.sent : LIST_ORDER.default);
  const limit = Math.min(Number(q.get("limit")) || 300, 1000);
  const offset = Number(q.get("offset")) || 0;
  const sql = `SELECT p.*,
      (SELECT COUNT(*)::int FROM prospects o WHERE o.domain = p.domain AND o.id <> p.id AND o.status = 'sent') AS domain_sent
    FROM prospects p ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY ${order} LIMIT ? OFFSET ?`;
  const { results } = await env.DB.prepare(sql).bind(...args, limit, offset).all();
  return json({ prospects: results });
}

async function facets(env) {
  const [sectors, countries] = await Promise.all([
    env.DB.prepare("SELECT sector AS v, COUNT(*)::int AS n FROM prospects WHERE sector IS NOT NULL GROUP BY sector ORDER BY n DESC, sector").all(),
    env.DB.prepare("SELECT country AS v, COUNT(*)::int AS n FROM prospects WHERE country IS NOT NULL GROUP BY country ORDER BY n DESC, country").all(),
  ]);
  return json({ sectors: sectors.results, countries: countries.results, grades: GRADES, tracks: TRACKS, stages: STAGES, replies: REPLY_CATEGORIES });
}

async function updateProspect(request, env, id) {
  const body = await readJson(request);
  const p = await getProspect(env, id);
  if (!p) return json({ error: "not_found" }, 404);
  const editable = ["subject", "body", "email", "contact_name", "contact_role", "company", "notes", "email_grade", "track", "timezone", "country", "sector"];
  const sets = [];
  const args = [];
  const changed = [];
  for (const k of editable) {
    if (!(k in body)) continue;
    let v = String(body[k] ?? "").trim();
    if (k === "email") {
      v = v.toLowerCase();
      if (!EMAIL_RE.test(v)) return json({ error: "bad_email" }, 400);
    }
    if (["subject", "body", "email", "company"].includes(k) && !v) return json({ error: "empty_" + k }, 400);
    if (k === "email_grade" && !GRADES.includes(v)) return json({ error: "bad_grade" }, 400);
    if (k === "track" && v && !TRACKS.includes(v)) return json({ error: "bad_track" }, 400);
    if (k === "timezone" && v && !isZone(v)) return json({ error: "bad_timezone" }, 400);
    if (k === "country") v = v.toUpperCase();
    if ((p[k] ?? "") === v) continue;
    sets.push(`${k} = ?`);
    args.push(v || null);
    changed.push(k);
    if (k === "email_grade") sets.push("grade_manual = 1");
    if (k === "track") sets.push("track_manual = 1");
    if (k === "timezone") sets.push("tz_manual = 1");
  }
  // Once the draft is edited here, later radar files no longer overwrite it.
  if (changed.includes("subject") || changed.includes("body")) sets.push("edited = 1");
  if (changed.includes("email") && !p.grade_manual && !changed.includes("email_grade")) {
    sets.push("email_grade = ?");
    args.push(gradeOf({ email: body.email.trim().toLowerCase(), role: body.contact_role ?? p.contact_role, priority: p.priority }));
  }
  const ops = [];
  // An approved message must be approved again after its text or address changes.
  const reapprove = ["subject", "body", "email"].some((k) => changed.includes(k)) && ["approved", "scheduled"].includes(p.stage);
  if (reapprove) {
    sets.push("stage = 'discovered'", "approved_at = NULL", "scheduled_at = NULL", "send_window = NULL", `stage_changed_at = ${NOW}`);
    ops.push(eventStmt(env, id, "unapproved", p.stage, "discovered", "edited after approval: " + changed.join(", ")));
  }
  let newStage = null;
  if ("stage" in body && body.stage !== p.stage) {
    newStage = String(body.stage);
    if (!SET_BY_HAND.includes(newStage)) return json({ error: "bad_stage" }, 400);
    if (reapprove && newStage !== "dnc") newStage = null;
    else {
      sets.push("stage = ?", `stage_changed_at = ${NOW}`);
      args.push(newStage);
      if (["discovered", "dnc"].includes(newStage)) sets.push("scheduled_at = NULL", "send_window = NULL");
      if (newStage === "discovered") sets.push("approved_at = NULL");
      ops.push(eventStmt(env, id, "stage", p.stage, newStage, body.stage_note || null));
    }
  }
  if (changed.length) ops.push(eventStmt(env, id, "edited", null, null, changed.join(", ")));
  if (!sets.length) return json({ prospect: p });
  sets.push(`updated_at = ${NOW}`);
  try {
    await env.DB.batch([env.DB.prepare(`UPDATE prospects SET ${sets.join(", ")} WHERE id = ?`).bind(...args, id), ...ops]);
  } catch (e) {
    if (/unique|duplicate key/i.test(String(e.message))) return json({ error: "email_exists" }, 409);
    throw e;
  }
  return json({ prospect: await getProspect(env, id), reapprove });
}

async function timeline(env, id) {
  const [events, replies, sends] = await Promise.all([
    env.DB.prepare("SELECT * FROM events WHERE prospect_id = ? ORDER BY id DESC LIMIT 200").bind(id).all(),
    env.DB.prepare("SELECT * FROM replies WHERE prospect_id = ? ORDER BY received_at DESC, id DESC").bind(id).all(),
    env.DB.prepare(`SELECT id, kind, is_test, dry_run, to_email, subject, body_text, send_window, local_tz, local_time, sent_at, via, provider_id
      FROM sends WHERE prospect_id = ? ORDER BY id DESC`).bind(id).all(),
  ]);
  return json({ events: events.results, replies: replies.results, sends: sends.results });
}

/* ------------------------------------------------ Approval and schedule */

// Loads what scheduling needs: the daily limit, sends already planned per Riyadh day, and the morning/afternoon split.
async function scheduleContext(env) {
  const settings = await getSettings(env);
  const [planned, sentDays, split] = await Promise.all([
    env.DB.prepare("SELECT scheduled_at FROM prospects WHERE stage IN ('scheduled','sending') AND scheduled_at IS NOT NULL").all(),
    env.DB.prepare("SELECT sent_at FROM sends WHERE is_test = 0 AND sent_at >= ?").bind(dayStart()).all(),
    env.DB.prepare(`SELECT w, COUNT(*)::int AS n FROM (
        SELECT send_window AS w FROM prospects WHERE stage IN ('scheduled','sending') AND send_window IS NOT NULL
        UNION ALL SELECT send_window AS w FROM sends WHERE is_test = 0 AND kind = 'initial' AND send_window IS NOT NULL) x GROUP BY w`).all(),
  ]);
  const days = new Map();
  const add = (t) => { const k = riyadhDay(t); days.set(k, (days.get(k) || 0) + 1); };
  planned.results.forEach((r) => add(r.scheduled_at));
  sentDays.results.forEach((r) => add(r.sent_at));
  const windows = { morning: 0, afternoon: 0 };
  split.results.forEach((r) => { if (r.w in windows) windows[r.w] = r.n; });
  return {
    settings,
    limit: settings.daily_limit,
    taken: planned.results.map((r) => Date.parse(r.scheduled_at)),
    days,
    windows,
    note(utc, w) { this.taken.push(Date.parse(utc)); add(utc); if (w in this.windows) this.windows[w]++; },
  };
}

async function single(env, id, fn) {
  const p = await getProspect(env, id);
  if (!p) return json({ error: "not_found" }, 404);
  const ctx = await scheduleContext(env);
  const r = await fn(p, ctx);
  const prospect = await getProspect(env, id);
  if (r.error) return json({ ...r, prospect }, r.code || 409);
  return json({ ok: true, ...r, prospect });
}

async function approve(env, p, ctx) {
  if (["approved", "scheduled", "sending"].includes(p.stage)) return { ok: true, already: true };
  if (p.stage !== "discovered") return { error: "bad_stage", code: 409 };
  if (!p.email) return { error: "no_email", code: 400 };
  if (!p.subject || !p.body) return { error: "no_draft", code: 400 };
  const hit = (await loadSuppression(env))(p);
  if (hit) { await applySuppression(env, hit, { onlyId: p.id }); return { error: "suppressed", code: 409 }; }
  await env.DB.batch([
    env.DB.prepare(`UPDATE prospects SET stage = 'approved', approved_at = ${NOW}, error = NULL, stage_changed_at = ${NOW}, updated_at = ${NOW} WHERE id = ?`).bind(p.id),
    eventStmt(env, p.id, "approved", p.stage, "approved"),
  ]);
  // With a clear suggested time from the radar, the message is scheduled straight away; otherwise it waits in the manual list.
  if (p.schedule_mode === "suggested" && p.suggested_at && (p.timezone || zoneForCountry(p.country).tz)) {
    const r = await schedule(env, { ...p, stage: "approved" }, ctx, { from: "suggested" });
    return { ok: true, scheduled: !r.error, schedule: r };
  }
  return { ok: true, scheduled: false };
}

async function unapprove(env, p, type) {
  if (!["approved", "scheduled"].includes(p.stage)) return { error: "bad_stage", code: 409 };
  await env.DB.batch([
    env.DB.prepare(`UPDATE prospects SET stage = 'discovered', approved_at = NULL, scheduled_at = NULL, send_window = NULL, stage_changed_at = ${NOW}, updated_at = ${NOW} WHERE id = ?`).bind(p.id),
    eventStmt(env, p.id, type, p.stage, "discovered"),
  ]);
  return { ok: true };
}

async function cancelSchedule(env, p) {
  if (p.stage !== "scheduled") return { error: "bad_stage", code: 409 };
  await env.DB.batch([
    env.DB.prepare(`UPDATE prospects SET stage = 'approved', scheduled_at = NULL, send_window = NULL, stage_changed_at = ${NOW}, updated_at = ${NOW} WHERE id = ?`).bind(p.id),
    eventStmt(env, p.id, "unscheduled", "scheduled", "approved", p.scheduled_at),
  ]);
  return { ok: true };
}

// Schedules an approved message.
//  { local: "2026-12-22T09:45", timezone } or { utc } -> that exact time, chosen by hand (rules are reported as warnings).
//  { from: "suggested" } -> the radar's suggested time, moved to the next valid slot if it breaks a rule.
//  {} -> the next valid slot, balancing the morning and afternoon windows.
async function schedule(env, p, ctx, opts = {}) {
  if (!["approved", "scheduled"].includes(p.stage)) return { error: p.stage === "discovered" ? "not_approved" : "bad_stage", code: 409 };
  let tz = isZone(opts.timezone) ? opts.timezone : p.timezone || zoneForCountry(p.country).tz;
  const cc = String(p.country || "").toUpperCase();
  if (p.stage === "scheduled") ctx.taken = ctx.taken.filter((t) => t !== Date.parse(p.scheduled_at));
  let utc = null, win = null, warnings = [], adjusted = null;

  if (opts.local || opts.utc) {
    if (opts.local) {
      const m = String(opts.local).match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
      if (!m || !tz) return { error: tz ? "bad_time" : "no_timezone", code: 400 };
      utc = iso(zonedToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], tz));
    } else {
      const d = new Date(opts.utc);
      if (isNaN(d)) return { error: "bad_time", code: 400 };
      utc = iso(d);
      tz = tz || RIYADH;
    }
    const chk = checkSlot(utc, { tz, cc });
    if (chk.problems.includes("past")) return { error: "past_time", code: 400 };
    warnings = chk.problems;
    if ((ctx.days.get(riyadhDay(utc)) || 0) >= ctx.limit) warnings.push("daily_limit");
    win = chk.window;
  } else {
    if (!tz) return { error: "no_timezone", code: 400 };
    const fair = ctx.windows.morning <= ctx.windows.afternoon ? "morning" : "afternoon";
    const dayCount = (k) => ctx.days.get(k) || 0;
    if (opts.from === "suggested" && p.suggested_at) {
      const chk = checkSlot(p.suggested_at, { tz, cc });
      const clash = ctx.taken.some((t) => Math.abs(t - Date.parse(p.suggested_at)) < 4 * 60e3);
      const full = dayCount(riyadhDay(p.suggested_at)) >= ctx.limit;
      if (!chk.problems.length && !clash && !full) { utc = p.suggested_at; win = chk.window; }
      else {
        adjusted = [...chk.problems, ...(clash ? ["clash"] : []), ...(full ? ["daily_limit"] : [])];
        const s = nextSlot({ tz, cc, after: Date.parse(p.suggested_at), prefer: p.suggested_window || chk.window || fair, taken: ctx.taken, dayCount, limit: ctx.limit, jitter: p.id * 3 });
        if (s) { utc = s.utc; win = s.window; }
      }
    } else {
      const s = nextSlot({ tz, cc, prefer: opts.window || p.suggested_window || fair, only: opts.window || null, taken: ctx.taken, dayCount, limit: ctx.limit, jitter: p.id * 3 });
      if (s) { utc = s.utc; win = s.window; }
    }
    if (!utc) return { error: "no_slot", code: 409 };
  }
  const local = localParts(new Date(utc), tz);
  const detail = `${localIso(local).replace("T", " ")} ${tz}${win ? " · " + win : ""}${adjusted ? " · adjusted: " + adjusted.join(", ") : ""}${warnings.length ? " · warnings: " + warnings.join(", ") : ""}`;
  await env.DB.batch([
    env.DB.prepare(`UPDATE prospects SET stage = 'scheduled', scheduled_at = ?, send_window = ?, timezone = ?, error = NULL,
        stage_changed_at = CASE WHEN stage = 'scheduled' THEN stage_changed_at ELSE ${NOW} END, updated_at = ${NOW} WHERE id = ?`).bind(utc, win, tz, p.id),
    eventStmt(env, p.id, p.stage === "scheduled" ? "rescheduled" : "scheduled", p.stage, "scheduled", detail),
  ]);
  ctx.note(utc, win);
  return { ok: true, scheduled_at: utc, window: win, timezone: tz, warnings, adjusted };
}

async function bulk(request, env, origin) {
  const { action, ids = [], stage, window } = await readJson(request);
  if (!Array.isArray(ids) || !ids.length || ids.length > 500) return json({ error: "bad_ids" }, 400);
  const ctx = await scheduleContext(env);
  const results = [];
  for (const id of ids.map(Number)) {
    const p = await getProspect(env, id);
    if (!p) { results.push({ id, error: "not_found" }); continue; }
    let r;
    if (action === "approve") r = await approve(env, p, ctx);
    else if (action === "unapprove") r = await unapprove(env, p, "unapproved");
    else if (action === "schedule") r = await schedule(env, p, ctx, { window: WINDOWS[window] ? window : null });
    else if (action === "unschedule") r = await cancelSchedule(env, p);
    else if (action === "stage") {
      if (!SET_BY_HAND.includes(stage)) return json({ error: "bad_stage" }, 400);
      if (p.stage === stage) r = { ok: true };
      else {
        const clear = ["discovered", "dnc"].includes(stage) ? ", scheduled_at = NULL, send_window = NULL" : "";
        await env.DB.batch([
          env.DB.prepare(`UPDATE prospects SET stage = ?, stage_changed_at = ${NOW}, updated_at = ${NOW}${clear} WHERE id = ?`).bind(stage, id),
          eventStmt(env, id, "stage", p.stage, stage),
        ]);
        r = { ok: true };
      }
    } else return json({ error: "bad_action" }, 400);
    results.push({ id, ...r });
  }
  const { results: prospects } = await env.DB.prepare(`SELECT * FROM prospects WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids.map(Number)).all();
  return json({ results, prospects });
}

/* --------------------------------------------------------------- Send */

function envLimit(env) {
  const n = parseInt(env.DAILY_LIMIT, 10);
  return Number.isFinite(n) && n > 0 ? n : 40;
}

// The sending day starts at midnight in Riyadh (UTC+3, no daylight saving).
function dayStart() {
  const riyadh = new Date(Date.now() + 3 * 3600e3);
  const start = Date.UTC(riyadh.getUTCFullYear(), riyadh.getUTCMonth(), riyadh.getUTCDate()) - 3 * 3600e3;
  return new Date(start).toISOString().replace(/\.\d{3}Z$/, "Z");
}

async function sentToday(env) {
  const r = await env.DB.prepare("SELECT COUNT(*)::int AS n FROM sends WHERE is_test = 0 AND sent_at >= ?").bind(dayStart()).first();
  return r.n;
}

const isDryRun = (env) => env.DRY_RUN === "1" || env.DRY_RUN === "true";

// Sends one approved message and records the exact version that went out.
async function deliver(env, origin, p, via, settings) {
  if (p.status === "sent" || ["sent", "replied", "meeting", "proposal", "won"].includes(p.stage)) return { error: "already_sent", code: 409 };
  if (!["approved", "scheduled", "sending"].includes(p.stage)) return { error: p.stage === "dnc" ? "suppressed" : "not_approved", code: 409 };
  const back = async (error, status = null) => {
    // A message that could not go out goes back to the "approved" list with the reason.
    await env.DB.batch([
      env.DB.prepare(`UPDATE prospects SET stage = 'approved', scheduled_at = NULL, send_window = NULL, error = ?, status = COALESCE(?, status), updated_at = ${NOW} WHERE id = ?`)
        .bind(error, status, p.id),
      eventStmt(env, p.id, "send_failed", p.stage, "approved", error),
    ]);
  };
  if (!p.email) { await back("no email"); return { error: "no_email", code: 400 }; }
  if (!p.subject || !p.body) { await back("no draft"); return { error: "no_draft", code: 400 }; }
  const hit = (await loadSuppression(env))(p);
  if (hit) { await applySuppression(env, hit, { onlyId: p.id }); return { error: "suppressed", code: 409 }; }
  const limit = settings.daily_limit;
  if ((await sentToday(env)) >= limit) return { error: "daily_limit", limit, code: 429 };
  const dryRun = isDryRun(env);
  const provider = mailProvider(env);
  if (!dryRun && !provider) return { error: "email_not_configured", code: 500 };

  const msg = buildEmail(env, p, `${origin}/u/${await unsubToken(env, p.email)}`, await loadSignature(env, origin));
  let providerId = null;
  if (dryRun) providerId = "dry-run-" + crypto.randomUUID();
  else {
    try {
      providerId = provider === "smtp" ? await sendSmtp(env, msg) : await sendResend(env, msg, p);
    } catch (err) {
      const errText = String((err && err.message) || err).slice(0, 300);
      await back(errText, "failed");
      return { error: "send_failed", message: errText, code: 502 };
    }
  }
  const tz = p.timezone || zoneForCountry(p.country).tz || RIYADH;
  const lp = localParts(new Date(), tz);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO sends (prospect_id, kind, is_test, dry_run, to_email, subject, body_text, body_html, send_window, local_tz, local_time, local_weekday, provider_id, via)
      VALUES (?, 'initial', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(p.id, dryRun ? 1 : 0, p.email, msg.subject, msg.text, msg.html,
      windowOfMinutes(lp.h * 60 + lp.mi), tz, localIso(lp), lp.wd, providerId, via),
    env.DB.prepare(`UPDATE prospects SET status = 'sent', stage = 'sent', error = NULL, provider_id = ?, scheduled_at = NULL,
        sent_at = ${NOW}, stage_changed_at = ${NOW}, updated_at = ${NOW} WHERE id = ?`).bind(providerId, p.id),
    eventStmt(env, p.id, "sent", p.stage === "sending" ? "scheduled" : p.stage, "sent", `${via}${dryRun ? " · dry run" : ""} · ${p.email}`),
  ]);
  return { ok: true, dry_run: dryRun };
}

async function sendNow(env, origin, id) {
  const p = await getProspect(env, id);
  if (!p) return json({ error: "not_found" }, 404);
  const r = await deliver(env, origin, p, "manual", await getSettings(env));
  const prospect = await getProspect(env, id);
  if (r.error) return json({ ...r, prospect }, r.code || 409);
  return json({ ok: true, dry_run: r.dry_run, prospect });
}

// Sends the message to the team's own mailbox, as a check before approval. Not counted anywhere.
async function sendTest(env, origin, id) {
  const p = await getProspect(env, id);
  if (!p) return json({ error: "not_found" }, 404);
  if (!p.subject || !p.body) return json({ error: "no_draft" }, 400);
  const to = cleanEmail(env.TEST_EMAIL || env.REPLY_TO || env.SMTP_USER);
  if (!EMAIL_RE.test(to)) return json({ error: "no_test_address" }, 400);
  const dryRun = isDryRun(env);
  const provider = mailProvider(env);
  if (!dryRun && !provider) return json({ error: "email_not_configured" }, 500);
  const msg = buildEmail(env, { ...p, email: to, subject: `[Test] ${p.subject}` }, `${origin}/u/test`, await loadSignature(env, origin));
  let providerId = "dry-run-" + crypto.randomUUID();
  if (!dryRun) {
    try { providerId = provider === "smtp" ? await sendSmtp(env, msg) : await sendResend(env, msg, { ...p, id: `test-${p.id}-${Date.now()}` }); }
    catch (err) { return json({ error: "send_failed", message: String((err && err.message) || err).slice(0, 300) }, 502); }
  }
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO sends (prospect_id, kind, is_test, dry_run, to_email, subject, body_text, body_html, provider_id, via)
      VALUES (?, 'test', 1, ?, ?, ?, ?, ?, ?, 'test')`).bind(p.id, dryRun ? 1 : 0, to, msg.subject, msg.text, msg.html, providerId),
    eventStmt(env, p.id, "test_sent", null, null, to),
  ]);
  return json({ ok: true, to, dry_run: dryRun });
}

async function preview(env, origin, id) {
  const p = await getProspect(env, id);
  if (!p) return json({ error: "not_found" }, 404);
  const msg = buildEmail(env, { ...p, email: p.email || "recipient@example.com", subject: p.subject || "", body: p.body || "" },
    `${origin}/u/preview`, await loadSignature(env, origin));
  return json({ from: msg.from, to: p.email, reply_to: msg.reply_to || null, subject: msg.subject, html: msg.html, text: msg.text });
}

// Called by the scheduler every few minutes: sends the scheduled messages that are due.
async function runScheduled(env, origin, max = 8, via = "auto") {
  const settings = await getSettings(env);
  const now = Date.now();
  const result = { at: iso(now), paused: settings.paused, sent: 0, failed: 0, rescheduled: 0, skipped: 0, details: [] };
  // A message stuck in "sending" (the function stopped mid-send) is not retried blindly: it goes back to the approved list.
  await env.DB.prepare(`UPDATE prospects SET stage = 'approved', scheduled_at = NULL, error = 'interrupted while sending: check the Sent folder before sending again'
    WHERE stage = 'sending' AND updated_at < ?`).bind(iso(now - 10 * 60e3)).run();
  if (!settings.paused) {
    const { results: due } = await env.DB.prepare("SELECT * FROM prospects WHERE stage = 'scheduled' AND scheduled_at <= ? ORDER BY scheduled_at LIMIT 30")
      .bind(iso(now)).all();
    let ctx = null;
    for (const p of due) {
      if (result.sent >= max) break;
      const tz = p.timezone || zoneForCountry(p.country).tz || RIYADH;
      const end = windowEnd(p.scheduled_at, tz) ?? Date.parse(p.scheduled_at) + 60 * 60e3;
      if (now > end + 20 * 60e3) {
        // The window has passed (the scheduler ran late): move it to the next valid slot rather than send at an odd hour.
        ctx = ctx || await scheduleContext(env);
        const r = await schedule(env, p, ctx, { window: p.send_window || null });
        result.rescheduled++; result.details.push({ id: p.id, company: p.company, rescheduled: r.scheduled_at || r.error });
        continue;
      }
      const claimed = await env.DB.prepare(`UPDATE prospects SET stage = 'sending', updated_at = ${NOW} WHERE id = ? AND stage = 'scheduled' RETURNING *`).bind(p.id).first();
      if (!claimed) continue;
      const r = await deliver(env, origin, claimed, "schedule", settings);
      if (r.error === "daily_limit") {
        await env.DB.prepare(`UPDATE prospects SET stage = 'scheduled', updated_at = ${NOW} WHERE id = ?`).bind(p.id).run();
        ctx = ctx || await scheduleContext(env);
        const s = await schedule(env, { ...p, stage: "scheduled" }, ctx, { window: p.send_window || null });
        result.rescheduled++; result.details.push({ id: p.id, company: p.company, rescheduled: s.scheduled_at || s.error, reason: "daily_limit" });
        continue;
      }
      if (r.error) { result.failed++; result.details.push({ id: p.id, company: p.company, error: r.error, message: r.message }); }
      else { result.sent++; result.details.push({ id: p.id, company: p.company, sent: true }); }
      await new Promise((res) => setTimeout(res, 1200));
    }
  }
  await setSetting(env, "last_run", result.at);
  await setSetting(env, "last_run_result", JSON.stringify({ sent: result.sent, failed: result.failed, rescheduled: result.rescheduled, paused: result.paused, via }));
  // Kept apart, so the dashboard can tell whether the automatic scheduler is really calling in.
  if (via === "auto") await setSetting(env, "last_auto_run", result.at);
  return result;
}

/* ------------------------------------------------------------ Replies */

async function logReply(request, env, id) {
  const body = await readJson(request);
  const category = String(body.category || "");
  if (!REPLY_CATEGORIES.includes(category)) return json({ error: "bad_category" }, 400);
  const p = await getProspect(env, id);
  if (!p) return json({ error: "not_found" }, 404);
  let received = body.received_at ? new Date(body.received_at) : new Date();
  if (isNaN(received)) received = new Date();
  const note = str(body.note).slice(0, 2000) || null;
  await env.DB.prepare("INSERT INTO replies (prospect_id, category, received_at, note, actor) VALUES (?, ?, ?, ?, ?)")
    .bind(id, category, iso(received), note, env.ACTOR || "system").run();
  const ops = [eventStmt(env, id, "reply", null, null, category + (note ? " · " + note.slice(0, 200) : ""))];
  const human = HUMAN_REPLY.includes(category);
  if (human) {
    ops.push(env.DB.prepare(`UPDATE prospects SET reply_category = ?, replied_at = COALESCE(replied_at, ?), updated_at = ${NOW} WHERE id = ?`).bind(category, iso(received), id));
    if (["sent", "scheduled", "approved", "discovered"].includes(p.stage)) {
      ops.push(env.DB.prepare(`UPDATE prospects SET stage = 'replied', scheduled_at = NULL, send_window = NULL, stage_changed_at = ${NOW} WHERE id = ?`).bind(id));
      ops.push(eventStmt(env, id, "stage", p.stage, "replied", category));
    }
  } else {
    ops.push(env.DB.prepare(`UPDATE prospects SET reply_category = COALESCE(reply_category, ?), updated_at = ${NOW} WHERE id = ?`).bind(category, id));
  }
  if (category === "bounced") ops.push(env.DB.prepare(`UPDATE prospects SET status = 'bounced' WHERE id = ?`).bind(id));
  await env.DB.batch(ops);

  // An unsubscribe request (or a bounce) goes on the suppression list. "suppress": "domain" blocks the whole company.
  let suppressed = null;
  const wantDomain = body.suppress === "domain";
  if (category === "unsubscribe" || category === "bounced" || body.suppress) {
    const sv = wantDomain && (p.domain || p.email)
      ? suppressionValue(p.domain || p.email.split("@")[1], "domain")
      : p.email ? suppressionValue(p.email, "email") : suppressionValue(p.company, "company");
    if (sv) {
      const reason = category === "bounced" ? "bounced" : category === "unsubscribe" ? "unsubscribe" : "reply: " + category;
      await env.DB.prepare(`INSERT INTO suppression (email, kind, reason, company, note) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (email) DO UPDATE SET kind = EXCLUDED.kind, reason = EXCLUDED.reason`).bind(sv.value, sv.kind, reason, p.company, note).run();
      suppressed = { ...sv };
      // A bounce blocks the address only; the company itself is not marked "do not contact".
      if (category !== "bounced") suppressed.affected = await applySuppression(env, { email: sv.value, kind: sv.kind, reason, company: p.company });
    }
  }
  return json({ ok: true, prospect: await getProspect(env, id), suppressed });
}

async function deleteReply(env, rid) {
  const r = await env.DB.prepare("DELETE FROM replies WHERE id = ? RETURNING prospect_id").bind(rid).first();
  if (!r) return json({ error: "not_found" }, 404);
  const last = await env.DB.prepare(`SELECT category FROM replies WHERE prospect_id = ?
    ORDER BY CASE WHEN category IN ('auto_reply','bounced') THEN 1 ELSE 0 END, received_at DESC, id DESC LIMIT 1`).bind(r.prospect_id).first();
  await env.DB.batch([
    env.DB.prepare(`UPDATE prospects SET reply_category = ?, updated_at = ${NOW} WHERE id = ?`).bind(last ? last.category : null, r.prospect_id),
    eventStmt(env, r.prospect_id, "reply_deleted", null, null, null),
  ]);
  return json({ ok: true, prospect: await getProspect(env, r.prospect_id) });
}

/* ----------------------------------------------- Road to 100 + analytics */

const scoreBand = (s) => s == null ? "—" : s >= 80 ? "80+" : s >= 70 ? "70–79" : s >= 60 ? "60–69" : "<60";

async function campaign(env) {
  const settings = await getSettings(env);
  const [sends, replies, reached] = await Promise.all([
    env.DB.prepare(`SELECT s.prospect_id, s.send_window, s.local_weekday, s.sent_at, p.sector, p.country, p.email_grade, p.track, p.score, p.stage
      FROM sends s LEFT JOIN prospects p ON p.id = s.prospect_id
      WHERE s.kind = 'initial' AND s.is_test = 0 AND s.dry_run = 0`).all(),
    env.DB.prepare("SELECT prospect_id, category FROM replies").all(),
    env.DB.prepare("SELECT DISTINCT prospect_id, to_stage FROM events WHERE to_stage IN ('meeting','proposal','won')").all(),
  ]);
  const byP = new Map();
  for (const r of replies.results) {
    if (!byP.has(r.prospect_id)) byP.set(r.prospect_id, new Set());
    byP.get(r.prospect_id).add(r.category);
  }
  const stageRank = (s) => ({ meeting: 1, proposal: 2, won: 3 }[s] || 0);
  const reachedBy = new Map();
  for (const r of reached.results) reachedBy.set(r.prospect_id, Math.max(reachedBy.get(r.prospect_id) || 0, stageRank(r.to_stage)));

  const seen = new Set();
  const rows = [];
  for (const s of sends.results) {
    if (s.prospect_id != null && seen.has(s.prospect_id)) continue; // one initial message per company
    if (s.prospect_id != null) seen.add(s.prospect_id);
    const cats = byP.get(s.prospect_id) || new Set();
    const has = (list) => list.some((c) => cats.has(c));
    rows.push({
      ...s,
      replied: has(HUMAN_REPLY), positive: has(POSITIVE), negative: has(NEGATIVE), unsub: cats.has("unsubscribe"),
      rank: Math.max(reachedBy.get(s.prospect_id) || 0, stageRank(s.stage)),
    });
  }
  const sys = {
    sent: rows.length,
    replies: rows.filter((r) => r.replied).length,
    positive: rows.filter((r) => r.positive).length,
    negative: rows.filter((r) => r.negative).length,
    unsubscribe: rows.filter((r) => r.unsub).length,
  };
  const b = settings;
  const sent = b.baseline_sent + sys.sent;
  const road = {
    target: b.target,
    sent,
    remaining: Math.max(0, b.target - sent),
    progress: b.target ? sent / b.target : 0,
    replies: b.baseline_replies + sys.replies,
    positive: b.baseline_positive + sys.positive,
    negative: b.baseline_negative + sys.negative,
    unsubscribe: b.baseline_unsubscribe + sys.unsubscribe,
    baseline: { sent: b.baseline_sent, replies: b.baseline_replies, positive: b.baseline_positive, negative: b.baseline_negative, unsubscribe: b.baseline_unsubscribe },
    system: sys,
  };
  road.reply_rate = sent ? road.replies / sent : 0;

  const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const group = (keyOf) => {
    const m = new Map();
    for (const r of rows) {
      const k = keyOf(r) ?? "—";
      const g = m.get(k) || { key: String(k), sent: 0, replies: 0, positive: 0 };
      g.sent++; if (r.replied) g.replies++; if (r.positive) g.positive++;
      m.set(k, g);
    }
    return [...m.values()].map((g) => ({ ...g, rate: g.sent ? g.replies / g.sent : 0 })).sort((a, b2) => b2.sent - a.sent || a.key.localeCompare(b2.key));
  };
  const analytics = {
    sector: group((r) => r.sector),
    country: group((r) => r.country),
    grade: group((r) => r.email_grade),
    window: group((r) => r.send_window),
    weekday: group((r) => r.local_weekday == null ? null : WD[r.local_weekday]),
    score: group((r) => scoreBand(r.score)),
    track: group((r) => r.track),
  };
  const funnel = [
    { stage: "sent", n: sent },
    { stage: "replied", n: road.replies },
    { stage: "meeting", n: rows.filter((r) => r.rank >= 1).length },
    { stage: "proposal", n: rows.filter((r) => r.rank >= 2).length },
    { stage: "won", n: rows.filter((r) => r.rank >= 3).length },
  ];
  return json({ road, analytics, funnel, settings });
}

/* -------------------------------------------------------------- Reports */

async function listBatches(env) {
  const { results } = await env.DB.prepare(`SELECT b.id, b.filename, b.report_id, b.report_date, b.source, b.rows_total, b.rows_added, b.rows_updated,
      b.rows_skipped, b.rows_duplicate, b.rows_excluded, b.rows_invalid, b.summary, b.created_at, (b.raw IS NOT NULL) AS has_raw,
      (SELECT COUNT(*)::int FROM prospects p WHERE p.last_batch_id = b.id AND p.status = 'sent') AS sent,
      (SELECT COUNT(*)::int FROM prospects p WHERE p.last_batch_id = b.id AND p.stage = 'discovered') AS pending
    FROM batches b ORDER BY b.id DESC LIMIT 200`).all();
  return json({ batches: results });
}

// One imported report: its summary, the opportunities it carried and every source it cited.
async function batchDetail(env, id) {
  const b = await env.DB.prepare("SELECT * FROM batches WHERE id = ?").bind(id).first();
  if (!b) return json({ error: "not_found" }, 404);
  const { results: opps } = await env.DB.prepare(`SELECT h.opportunity_id, h.score, h.priority, h.signal, p.id, p.company, p.domain, p.stage, p.email_grade
      FROM radar_history h LEFT JOIN prospects p ON p.opportunity_id = h.opportunity_id
      WHERE h.batch_id = ? OR h.report_id = ? ORDER BY h.score DESC NULLS LAST`).bind(id, b.report_id || "").all();
  const sources = [];
  let raw = null;
  try { raw = b.raw ? JSON.parse(b.raw) : null; } catch { raw = null; }
  if (raw && Array.isArray(raw.opportunities)) {
    for (const o of raw.opportunities) {
      const list = o && o.signal && Array.isArray(o.signal.sources) ? o.signal.sources : [];
      for (const s of list) if (s && s.url) sources.push({ company: o.company && o.company.name, url: s.url, published_on: s.published_on || null, evidence_ar: s.evidence_ar || null });
    }
  }
  const { raw: _r, ...rest } = b;
  return json({ batch: rest, opportunities: opps, sources, report_meta: raw ? { report_id: raw.report_id, report_date: raw.report_date, market: raw.market, summary: raw.summary || null, timezone: raw.timezone || null } : null });
}

// Which service sends the email: a mailbox over SMTP (Zoho Mail) when SMTP_USER and SMTP_PASS are set,
// otherwise Resend when RESEND_API_KEY is set.
function mailProvider(env) {
  if (!env.FROM_EMAIL) return null;
  if (env.SMTP_USER && env.SMTP_PASS) return "smtp";
  if (env.RESEND_API_KEY) return "resend";
  return null;
}

let smtpTransport = null;
async function sendSmtp(env, msg) {
  if (!smtpTransport) {
    const { default: nodemailer } = await import("nodemailer");
    const port = parseInt(env.SMTP_PORT, 10) || 465;
    smtpTransport = nodemailer.createTransport({
      host: env.SMTP_HOST || "smtppro.zoho.com",
      port,
      secure: port === 465, // 465 = SSL; 587 = STARTTLS
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000,
    });
  }
  const info = await smtpTransport.sendMail({
    from: msg.from,
    to: msg.to,
    bcc: msg.bcc,
    replyTo: msg.reply_to,
    subject: msg.subject,
    text: msg.text,
    html: msg.html,
    headers: msg.headers,
  });
  if (info.rejected && info.rejected.length) throw new Error("Rejected by the mail server: " + info.rejected.join(", "));
  return info.messageId || null;
}

async function sendResend(env, msg, p) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `sg-prospect-${p.id}-${p.email}`,
    },
    body: JSON.stringify(msg),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data && (data.message || data.name)) || `HTTP ${res.status}`);
  return data.id || null;
}

function isArabic(p) {
  const lang = (p.language || "").toLowerCase();
  if (lang.startsWith("ar") || lang.includes("عرب")) return true;
  if (lang) return false;
  return /[\u0600-\u06FF]/.test(p.subject + p.body);
}

// The email reads like one written by hand: the body as written, then the signature.
// An unsubscribe line and List-Unsubscribe headers mark mail as bulk, so they are off unless UNSUBSCRIBE_LINK=1.
export function buildEmail(env, p, unsubUrl, signature = null) {
  const ar = isArabic(p);
  const withUnsub = env.UNSUBSCRIBE_LINK === "1" || env.UNSUBSCRIBE_LINK === "true";
  const dir = ar ? "rtl" : "ltr";
  const body = p.body.trim();

  let text = body;
  if (signature && signature.text) text += `\n\n${signature.text}`;
  if (withUnsub) {
    text += ar
      ? `\n\n--\nإذا كنت لا ترغب في تلقي رسائل منّا، يمكنك إلغاء الاشتراك: ${unsubUrl}`
      : `\n\n--\nIf you'd rather not hear from us, unsubscribe here: ${unsubUrl}`;
  }
  text += "\n";

  const paras = body.split(/\n{2,}/).map((para) =>
    `<div style="margin:0 0 14px">${linkify(escapeHtml(para)).replace(/\n/g, "<br>")}</div>`).join("");
  const sigHtml = signature && signature.html ? `<div dir="ltr" style="margin-top:24px">${signature.html}</div>` : "";
  const unsubHtml = !withUnsub ? "" : `<div style="margin:24px 0 0;font-size:12px;color:#76767A">${ar
    ? `إذا كنت لا ترغب في تلقي رسائل منّا، <a href="${escapeHtml(unsubUrl)}" style="color:#76767A">ألغِ الاشتراك</a>.`
    : `If you'd rather not hear from us, <a href="${escapeHtml(unsubUrl)}" style="color:#76767A">unsubscribe</a>.`}</div>`;
  const html = `<div dir="${dir}" style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#222222;text-align:${ar ? "right" : "left"}">${paras}${sigHtml}${unsubHtml}</div>`;

  const msg = { from: env.FROM_EMAIL, to: [p.email], subject: p.subject, text, html };
  if (withUnsub) {
    msg.headers = { "List-Unsubscribe": `<${unsubUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
  }
  if (env.REPLY_TO) msg.reply_to = env.REPLY_TO;
  if (env.BCC_EMAIL) msg.bcc = [env.BCC_EMAIL];
  return msg;
}

// The signature is the site's own assets/email/signature.html, so it always matches the published one.
// SIGNATURE_URL overrides the address; SIGNATURE=off sends without it. Kept for 10 minutes per instance.
let signatureCache = { url: null, at: 0, value: null };
export async function loadSignature(env, origin) {
  if ((env.SIGNATURE || "").toLowerCase() === "off") return null;
  const url = env.SIGNATURE_URL || `${origin}/assets/email/signature.html`;
  if (signatureCache.url === url && Date.now() - signatureCache.at < 10 * 60e3) return signatureCache.value;
  let value = null;
  try {
    const res = await fetch(url, { headers: { Accept: "text/html" } });
    if (res.ok) {
      const html = (await res.text()).trim();
      if (html) value = { html, text: signatureText(html) };
    } else {
      console.error("signature fetch failed", url, res.status);
    }
  } catch (err) {
    console.error("signature fetch failed", url, err);
  }
  signatureCache = { url, at: Date.now(), value };
  return value;
}

// Plain-text version of the HTML signature, one line per block.
export function signatureText(html) {
  return html
    .replace(/\s+/g, " ")
    .replace(/<(br|\/div|\/tr|\/p)\b[^>]*>/gi, "\n")
    .replace(/<\/td>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n");
}

function linkify(s) {
  return s.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" style="color:#00563B">$1</a>');
}

/* --------------------------------------------------------- Unsubscribe */

async function unsubToken(env, email) {
  const sig = (await hmac(env.SESSION_SECRET, "unsub:" + email)).slice(0, 32);
  return `${b64url(email)}.${sig}`;
}

async function unsubscribeRoute(request, env, url, pathname) {
  const token = decodeURIComponent(pathname.slice(3));
  const [enc, sig] = token.split(".");
  let email = "";
  try { email = fromB64url(enc || ""); } catch { /* bad token */ }
  const valid = email && sig && env.SESSION_SECRET &&
    await safeEqual(sig, (await hmac(env.SESSION_SECRET, "unsub:" + email)).slice(0, 32), env.SESSION_SECRET);
  if (!valid) return page("Link not valid", "<p>This unsubscribe link is not valid. Reply to the email and we will remove you by hand.</p>", 400);

  if (request.method === "POST") {
    await env.DB.prepare("INSERT INTO suppression (email, kind, reason) VALUES (?, 'email', 'unsubscribed') ON CONFLICT DO NOTHING").bind(email).run();
    env.ACTOR = "unsubscribe-link";
    await applySuppression(env, { email, kind: "email", reason: "unsubscribed" });
    return page("Unsubscribed", `<p>${escapeHtml(email)} will not receive any more emails from Start Growth.</p>
      <p dir="rtl" lang="ar">لن تصلك رسائل أخرى من ستارت قروث على هذا العنوان.</p>`);
  }
  // A GET only shows a button, so link scanners in mail filters cannot unsubscribe people by visiting the link.
  return page("Unsubscribe", `<p>Stop emails from Start Growth to <strong>${escapeHtml(email)}</strong>?</p>
    <p dir="rtl" lang="ar">إيقاف رسائل ستارت قروث إلى هذا العنوان؟</p>
    <form method="post"><button type="submit">Unsubscribe · إلغاء الاشتراك</button></form>`);
}

function page(title, inner, status = 200) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${escapeHtml(title)} · Start Growth</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fff;color:#0A0A0A;font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:460px;padding:40px 24px}h1{font-size:22px;font-weight:500;margin:0 0 16px}p{margin:0 0 12px;color:#3A3A3A}
button{margin-top:12px;font:inherit;padding:12px 20px;border:1px solid #0A0A0A;background:#0A0A0A;color:#fff;cursor:pointer}
small{display:block;margin-top:32px;color:#A8A8AC;letter-spacing:.08em;text-transform:uppercase;font-size:11px}</style></head>
<body><main><h1>${escapeHtml(title)}</h1>${inner}<small>Start Growth</small></main></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

/* ------------------------------------------------------- Lists & stats */

async function stats(env) {
  const settings = await getSettings(env);
  const [counts, supp, noEmail, manual, ready, next] = await Promise.all([
    env.DB.prepare("SELECT stage, COUNT(*)::int AS n FROM prospects GROUP BY stage").all(),
    env.DB.prepare("SELECT COUNT(*)::int AS n FROM suppression").first(),
    env.DB.prepare("SELECT COUNT(*)::int AS n FROM prospects WHERE stage = 'discovered' AND email IS NULL").first(),
    env.DB.prepare("SELECT COUNT(*)::int AS n FROM prospects WHERE stage = 'approved' AND scheduled_at IS NULL").first(),
    env.DB.prepare("SELECT COUNT(*)::int AS n FROM prospects WHERE stage = 'discovered' AND email IS NOT NULL AND subject IS NOT NULL AND body IS NOT NULL").first(),
    env.DB.prepare("SELECT scheduled_at, company FROM prospects WHERE stage = 'scheduled' ORDER BY scheduled_at LIMIT 1").first(),
  ]);
  const by = Object.fromEntries(STAGES.map((s) => [s, 0]));
  for (const r of counts.results) by[r.stage === "sending" ? "scheduled" : r.stage] = (by[r.stage === "sending" ? "scheduled" : r.stage] || 0) + r.n;
  let lastRun = null;
  try { lastRun = settings.last_run_result ? { at: settings.last_run, ...JSON.parse(settings.last_run_result) } : null; } catch { lastRun = null; }
  return json({
    by_stage: by,
    total: Object.values(by).reduce((a, b) => a + b, 0),
    ready: ready.n,
    manual: manual.n,
    next_scheduled: next || null,
    sent_today: await sentToday(env),
    daily_limit: settings.daily_limit,
    paused: settings.paused,
    suppressed: supp.n,
    no_email: noEmail.n,
    dry_run: isDryRun(env),
    from: env.FROM_EMAIL || null,
    configured: !!mailProvider(env),
    provider: mailProvider(env) === "smtp" ? "zoho" : mailProvider(env),
    scheduler: {
      configured: !!env.CRON_SECRET,
      last_run: lastRun,
      last_auto_run: settings.last_auto_run,
      // The windows are an hour long, so the scheduler must call in at least every half hour.
      healthy: !!settings.last_auto_run && Date.now() - Date.parse(settings.last_auto_run) < 30 * 60e3,
    },
  });
}

async function exportCsv(env, url) {
  const stage = url.searchParams.get("stage");
  const cols = ["id", "opportunity_id", "stage", "status", "priority", "score", "email_grade", "track", "company", "website", "country", "sector",
    "contact_name", "contact_role", "email", "contact_url", "language", "subject", "body", "original_subject", "original_body", "reason", "next_action",
    "timezone", "suggested_at", "scheduled_at", "send_window", "reply_category", "replied_at", "source_url", "notes", "last_report_id", "created_at",
    "approved_at", "sent_at", "error"];
  const stmt = stage && stage !== "all"
    ? env.DB.prepare(`SELECT ${cols.join(",")} FROM prospects WHERE stage = ? ORDER BY id`).bind(stage)
    : env.DB.prepare(`SELECT ${cols.join(",")} FROM prospects ORDER BY id`);
  const { results } = await stmt.all();
  const esc = (v) => v == null ? "" : /[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const csv = "\uFEFF" + [cols.join(","), ...results.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\r\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="start-growth-outreach-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

/* ------------------------------------------------------------- Helpers */

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

async function readJson(request) {
  try { return await request.json(); } catch { return {}; }
}

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return b64urlBytes(new Uint8Array(sig));
}

// Compare two strings in constant time by comparing their HMACs.
async function safeEqual(a, b, secret) {
  const [x, y] = await Promise.all([hmac(secret, "cmp:" + a), hmac(secret, "cmp:" + b)]);
  let diff = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

function b64urlBytes(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const b64url = (str) => b64urlBytes(new TextEncoder().encode(str));
function fromB64url(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
