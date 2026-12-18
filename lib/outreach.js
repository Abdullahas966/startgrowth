// Start Growth outreach admin: API + unsubscribe pages.
// Runs as one Vercel Function (api/handler.js); the dashboard itself is static, in /admin.
import { getDb } from "./db.js";

const NOW = `to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

const COOKIE = "sg_session";
const SESSION_DAYS = 14;
const MAX_IMPORT_ROWS = 1000;
const STATUSES = ["new", "sent", "failed", "skipped", "replied"];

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

  if (path === "/api/login" && method === "POST") return login(request, env);
  if (path === "/api/logout" && method === "POST") return logout();
  if (path === "/api/session" && method === "GET") {
    const who = await isAuthed(request, env);
    return json({ authed: !!who, email: who || null });
  }

  // Automated imports may use a bearer token instead of the session cookie.
  const bearerOk = path === "/api/import" && method === "POST" && await bearerAuthed(request, env);
  if (!bearerOk) {
    if (!(await isAuthed(request, env))) return json({ error: "unauthorized" }, 401);
    if (method !== "GET" && !sameOrigin(request, url)) return json({ error: "bad_origin" }, 403);
  }

  if (path === "/api/stats" && method === "GET") return stats(env);
  if (path === "/api/prospects" && method === "GET") return listProspects(env, url);
  if (path === "/api/import" && method === "POST") return importRows(request, env, bearerOk ? "api" : "upload");
  if (path === "/api/batches" && method === "GET") return listBatches(env);
  if (path === "/api/export.csv" && method === "GET") return exportCsv(env, url);
  if (path === "/api/suppression" && method === "GET") return listSuppression(env);
  if (path === "/api/suppression" && method === "POST") return addSuppression(request, env);

  let m;
  if ((m = path.match(/^\/api\/suppression\/(.+)$/)) && method === "DELETE") {
    await env.DB.prepare("DELETE FROM suppression WHERE email = ?").bind(decodeURIComponent(m[1]).toLowerCase()).run();
    return json({ ok: true });
  }
  if ((m = path.match(/^\/api\/prospects\/(\d+)\/send$/)) && method === "POST") return sendOne(env, url, Number(m[1]));
  if ((m = path.match(/^\/api\/prospects\/(\d+)$/))) {
    if (method === "PATCH") return updateProspect(request, env, Number(m[1]));
    if (method === "DELETE") {
      await env.DB.prepare("DELETE FROM prospects WHERE id = ?").bind(Number(m[1])).run();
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

async function bearerAuthed(request, env) {
  if (!env.IMPORT_TOKEN) return false;
  const h = request.headers.get("Authorization") || "";
  if (!h.startsWith("Bearer ")) return false;
  return safeEqual(h.slice(7), env.IMPORT_TOKEN, env.SESSION_SECRET || env.IMPORT_TOKEN);
}

function sameOrigin(request, url) {
  const origin = request.headers.get("Origin");
  return !origin || origin === url.origin;
}

/* ------------------------------------------------------------ Import */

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
    };
  }
  const list = Array.isArray(p) ? p : Array.isArray(p.rows) ? p.rows : null;
  if (!list) return null;
  return { radar: false, meta: {}, rows: list.map(normalizeRow) };
}

async function importRows(request, env, source) {
  const payload = await readJson(request);
  const parsed = extractRows(payload);
  if (!parsed) return json({ error: "rows_missing" }, 400);
  const { radar, meta, rows } = parsed;
  if (rows.length > MAX_IMPORT_ROWS) return json({ error: "too_many_rows", max: MAX_IMPORT_ROWS }, 400);
  const dry = !!payload.dry;

  const [existing, suppressed] = await Promise.all([
    env.DB.prepare("SELECT id, opportunity_id, email, domain, status FROM prospects").all(),
    env.DB.prepare("SELECT email FROM suppression").all(),
  ]);
  const byKey = new Map(), byEmail = new Map();
  const sentDomains = new Set();
  for (const r of existing.results) {
    byKey.set(r.opportunity_id, r);
    if (r.email) byEmail.set(r.email, r);
    if (r.status === "sent" && r.domain) sentDomains.add(r.domain);
  }
  const blocked = new Set(suppressed.results.map((r) => r.email));

  const report = [];
  const inserts = [], updates = [];
  const seenKeys = new Set(), seenEmails = new Set();
  rows.forEach((row, i) => {
    const errors = validate(row, radar);
    const notes = [];
    let state, target = null;
    if (errors.length) state = "invalid";
    else if (seenKeys.has(row.opportunity_id) || (row.email && seenEmails.has(row.email))) state = "duplicate";
    else if (row.email && blocked.has(row.email)) state = "suppressed";
    else {
      target = byKey.get(row.opportunity_id) || (row.email ? byEmail.get(row.email) : null);
      if (target) {
        // A flat file without fresh radar data has nothing to refresh: treat as a duplicate.
        state = radar ? "update" : "duplicate";
        if (row.email && target.email !== row.email && byEmail.has(row.email)) delete row.email; // address belongs to another company
        if (state === "update") notes.push("status_" + target.status);
      } else {
        state = "add";
        if (row.email && byEmail.has(row.email)) { state = "duplicate"; }
      }
    }
    if (state === "add" || state === "update") {
      if (!row.email && !(target && target.email)) notes.push("no_email");
      if (row.domain && sentDomains.has(row.domain) && !(target && target.status === "sent")) notes.push("domain_contacted");
    }
    seenKeys.add(row.opportunity_id);
    if (row.email) seenEmails.add(row.email);
    if (state === "add") inserts.push(row);
    if (state === "update") updates.push({ id: target.id, row });
    const { brief, ...shown } = row;
    report.push({ line: i + 1, state, errors, notes, row: shown });
  });

  const count = (s) => report.filter((r) => r.state === s).length;
  const summary = {
    total: rows.length, add: inserts.length, update: updates.length,
    duplicate: count("duplicate"), invalid: count("invalid"), suppressed: count("suppressed"),
    no_email: report.filter((r) => (r.state === "add" || r.state === "update") && r.notes.includes("no_email")).length,
  };
  if (dry) return json({ dry: true, radar, meta, summary, report });

  const batch = await env.DB.prepare(`INSERT INTO batches (filename, report_id, source, rows_total, rows_added, rows_updated, rows_skipped)
      VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(
    str(payload.filename).slice(0, 200) || null, meta.report_id, source, rows.length,
    inserts.length, updates.length, rows.length - inserts.length - updates.length).first();

  const ins = env.DB.prepare(`INSERT INTO prospects
    (opportunity_id, batch_id, last_batch_id, last_report_id, company, website, domain, country, sector, contact_name, contact_role,
     email, contact_url, linkedin, language, subject, body, score, priority, reason, next_action, source_url, brief)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO NOTHING`);
  // Radar fields are refreshed; admin fields (status, notes, an edited draft, a typed-in email, send history) are kept.
  const upd = env.DB.prepare(`UPDATE prospects SET
      last_batch_id = ?, last_report_id = ?, last_seen = ${NOW},
      company = ?, website = COALESCE(?, website), domain = COALESCE(?, domain), country = COALESCE(?, country),
      sector = COALESCE(?, sector), contact_name = COALESCE(?, contact_name), contact_role = COALESCE(?, contact_role),
      email = COALESCE(email, ?), contact_url = COALESCE(?, contact_url), linkedin = COALESCE(?, linkedin),
      score = ?, priority = ?, reason = ?, next_action = ?, source_url = COALESCE(?, source_url), brief = COALESCE(?, brief),
      language = CASE WHEN edited = 0 AND status IN ('new','failed') THEN COALESCE(?, language) ELSE language END,
      subject = CASE WHEN edited = 0 AND status IN ('new','failed') THEN COALESCE(?, subject) ELSE subject END,
      body = CASE WHEN edited = 0 AND status IN ('new','failed') THEN COALESCE(?, body) ELSE body END,
      updated_at = ${NOW}
    WHERE id = ?`);
  const hist = env.DB.prepare(`INSERT INTO radar_history (report_id, opportunity_id, score, priority, signal) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (report_id, opportunity_id) DO UPDATE SET score = EXCLUDED.score, priority = EXCLUDED.priority, signal = EXCLUDED.signal`);
  const n = (v) => (v === undefined || v === "" ? null : v);
  const ops = [];
  for (const r of inserts) {
    ops.push(ins.bind(r.opportunity_id, batch.id, batch.id, meta.report_id, r.company, n(r.website), n(r.domain), n(r.country), n(r.sector),
      n(r.contact_name), n(r.contact_role), n(r.email), n(r.contact_url), n(r.linkedin), n(r.language), n(r.subject), n(r.body),
      n(r.score), n(r.priority), n(r.reason), n(r.next_action), n(r.source_url), n(r.brief)));
  }
  for (const { id, row: r } of updates) {
    ops.push(upd.bind(batch.id, meta.report_id, r.company, n(r.website), n(r.domain), n(r.country), n(r.sector),
      n(r.contact_name), n(r.contact_role), n(r.email), n(r.contact_url), n(r.linkedin),
      n(r.score), n(r.priority), n(r.reason), n(r.next_action), n(r.source_url), n(r.brief),
      n(r.language), n(r.subject), n(r.body), id));
  }
  if (meta.report_id) {
    for (const r of [...inserts, ...updates.map((u) => u.row)]) ops.push(hist.bind(meta.report_id, r.opportunity_id, n(r.score), n(r.priority), n(r.reason)));
  }
  for (let i = 0; i < ops.length; i += 50) await env.DB.batch(ops.slice(i, i + 50));

  return json({ ok: true, batch_id: batch.id, radar, meta, summary, report: report.filter((r) => r.state !== "add") });
}

/* ----------------------------------------------------------- Prospects */

async function listProspects(env, url) {
  const where = [];
  const args = [];
  const status = url.searchParams.get("status");
  if (status && status !== "all") { where.push("p.status = ?"); args.push(status); }
  const batch = url.searchParams.get("batch");
  if (batch) { where.push("p.last_batch_id = ?"); args.push(Number(batch)); }
  const priority = url.searchParams.get("priority");
  if (priority) { where.push("p.priority = ?"); args.push(priority); }
  const q = (url.searchParams.get("q") || "").trim();
  if (q) {
    where.push("(p.company ILIKE ? OR p.email ILIKE ? OR p.contact_name ILIKE ? OR p.sector ILIKE ? OR p.country ILIKE ? OR p.domain ILIKE ?)");
    const like = `%${q}%`;
    args.push(like, like, like, like, like, like);
  }
  const limit = Math.min(Number(url.searchParams.get("limit")) || 200, 500);
  const offset = Number(url.searchParams.get("offset")) || 0;
  const sql = `SELECT p.*,
      (SELECT COUNT(*)::int FROM prospects o WHERE o.domain = p.domain AND o.id <> p.id AND o.status = 'sent') AS domain_sent
    FROM prospects p ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY p.last_batch_id DESC, (p.email IS NULL) ASC,
      CASE p.priority WHEN 'high' THEN 0 WHEN 'review' THEN 1 WHEN 'watch' THEN 2 ELSE 3 END, COALESCE(p.score, -1) DESC, p.id ASC LIMIT ? OFFSET ?`;
  const { results } = await env.DB.prepare(sql).bind(...args, limit, offset).all();
  return json({ prospects: results });
}

async function updateProspect(request, env, id) {
  const body = await readJson(request);
  const editable = ["subject", "body", "email", "contact_name", "contact_role", "status", "company", "notes"];
  const sets = [];
  const args = [];
  for (const k of editable) {
    if (!(k in body)) continue;
    let v = String(body[k] ?? "").trim();
    if (k === "status" && !STATUSES.includes(v)) return json({ error: "bad_status" }, 400);
    if (k === "status" && v === "sent") return json({ error: "use_send" }, 400);
    if (k === "email") {
      v = v.toLowerCase();
      if (!EMAIL_RE.test(v)) return json({ error: "bad_email" }, 400);
    }
    if (["subject", "body", "email", "company"].includes(k) && !v) return json({ error: "empty_" + k }, 400);
    sets.push(`${k} = ?`);
    args.push(v || null);
  }
  if (!sets.length) return json({ error: "nothing_to_update" }, 400);
  // Once the draft is edited here, later radar files no longer overwrite it.
  if ("subject" in body || "body" in body) sets.push("edited = 1");
  sets.push(`updated_at = ${NOW}`);
  try {
    const row = await env.DB.prepare(`UPDATE prospects SET ${sets.join(", ")} WHERE id = ? RETURNING *`).bind(...args, id).first();
    if (!row) return json({ error: "not_found" }, 404);
    return json({ prospect: row });
  } catch (e) {
    if (/unique|duplicate key/i.test(String(e.message))) return json({ error: "email_exists" }, 409);
    throw e;
  }
}

/* --------------------------------------------------------------- Send */

function dailyLimit(env) {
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
  const r = await env.DB.prepare("SELECT COUNT(*)::int AS n FROM prospects WHERE sent_at >= ?").bind(dayStart()).first();
  return r.n;
}

async function sendOne(env, url, id) {
  const p = await env.DB.prepare("SELECT * FROM prospects WHERE id = ?").bind(id).first();
  if (!p) return json({ error: "not_found" }, 404);
  if (p.status === "sent") return json({ error: "already_sent", prospect: p }, 409);
  if (!p.email) return json({ error: "no_email", prospect: p }, 400);
  if (!p.subject || !p.body) return json({ error: "no_draft", prospect: p }, 400);

  const supp = await env.DB.prepare("SELECT reason FROM suppression WHERE email = ?").bind(p.email).first();
  if (supp) {
    const row = await setStatus(env, id, "skipped", "suppressed: " + supp.reason);
    return json({ error: "suppressed", prospect: row }, 409);
  }
  const limit = dailyLimit(env);
  if ((await sentToday(env)) >= limit) return json({ error: "daily_limit", limit }, 429);

  const dryRun = env.DRY_RUN === "1" || env.DRY_RUN === "true";
  const provider = mailProvider(env);
  if (!dryRun && !provider) return json({ error: "email_not_configured" }, 500);

  const origin = env.PUBLIC_URL ? env.PUBLIC_URL.replace(/\/+$/, "") : url.origin;
  const unsubUrl = `${origin}/u/${await unsubToken(env, p.email)}`;
  const msg = buildEmail(env, p, unsubUrl, await loadSignature(env, url.origin));

  let providerId = null;
  if (dryRun) {
    providerId = "dry-run-" + crypto.randomUUID();
  } else {
    try {
      providerId = provider === "smtp" ? await sendSmtp(env, msg) : await sendResend(env, msg, p);
    } catch (err) {
      const errText = String((err && err.message) || err).slice(0, 300);
      const row = await setStatus(env, id, "failed", errText);
      return json({ error: "send_failed", message: errText, prospect: row }, 502);
    }
  }

  const row = await env.DB.prepare(`UPDATE prospects SET status = 'sent', error = NULL, provider_id = ?,
      sent_at = ${NOW}, updated_at = ${NOW}
      WHERE id = ? RETURNING *`).bind(providerId, id).first();
  return json({ ok: true, dry_run: dryRun, prospect: row });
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

async function setStatus(env, id, status, error) {
  return env.DB.prepare(`UPDATE prospects SET status = ?, error = ?, updated_at = ${NOW}
    WHERE id = ? RETURNING *`).bind(status, error, id).first();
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
    await env.DB.prepare("INSERT INTO suppression (email, reason) VALUES (?, 'unsubscribed') ON CONFLICT DO NOTHING").bind(email).run();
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
  const counts = await env.DB.prepare("SELECT status, COUNT(*)::int AS n FROM prospects GROUP BY status").all();
  const by = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of counts.results) by[r.status] = r.n;
  const supp = await env.DB.prepare("SELECT COUNT(*)::int AS n FROM suppression").first();
  const noEmail = await env.DB.prepare("SELECT COUNT(*)::int AS n FROM prospects WHERE status = 'new' AND email IS NULL").first();
  return json({
    by_status: by,
    total: Object.values(by).reduce((a, b) => a + b, 0),
    sent_today: await sentToday(env),
    daily_limit: dailyLimit(env),
    suppressed: supp.n,
    no_email: noEmail.n,
    dry_run: env.DRY_RUN === "1" || env.DRY_RUN === "true",
    from: env.FROM_EMAIL || null,
    configured: !!mailProvider(env),
    provider: mailProvider(env) === "smtp" ? "zoho" : mailProvider(env),
  });
}

async function listBatches(env) {
  const { results } = await env.DB.prepare(`SELECT b.*,
      (SELECT COUNT(*)::int FROM prospects p WHERE p.last_batch_id = b.id AND p.status = 'sent') AS sent,
      (SELECT COUNT(*)::int FROM prospects p WHERE p.last_batch_id = b.id AND p.status = 'new') AS pending
    FROM batches b ORDER BY b.id DESC LIMIT 60`).all();
  return json({ batches: results });
}

async function listSuppression(env) {
  const { results } = await env.DB.prepare("SELECT * FROM suppression ORDER BY created_at DESC LIMIT 1000").all();
  return json({ suppression: results });
}

async function addSuppression(request, env) {
  const { email = "", reason = "manual" } = await readJson(request);
  const e = String(email).trim().toLowerCase();
  if (!EMAIL_RE.test(e)) return json({ error: "bad_email" }, 400);
  await env.DB.prepare("INSERT INTO suppression (email, reason) VALUES (?, ?) ON CONFLICT (email) DO UPDATE SET reason = EXCLUDED.reason").bind(e, String(reason).slice(0, 60)).run();
  await env.DB.prepare("UPDATE prospects SET status = 'skipped', error = 'suppressed: manual' WHERE email = ? AND status = 'new'").bind(e).run();
  return json({ ok: true });
}

async function exportCsv(env, url) {
  const status = url.searchParams.get("status");
  const cols = ["id", "opportunity_id", "status", "priority", "score", "company", "website", "country", "sector", "contact_name", "contact_role",
    "email", "contact_url", "language", "subject", "body", "reason", "next_action", "source_url", "notes", "last_report_id", "created_at", "sent_at", "error"];
  const stmt = status && status !== "all"
    ? env.DB.prepare(`SELECT ${cols.join(",")} FROM prospects WHERE status = ? ORDER BY id`).bind(status)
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
