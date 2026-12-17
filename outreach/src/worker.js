// Start Growth outreach admin: API + unsubscribe pages.
// Static files in ../public are served by the assets binding; only /api/* and /u/* reach this code.

const COOKIE = "sg_session";
const SESSION_DAYS = 14;
const MAX_IMPORT_ROWS = 1000;
const STATUSES = ["new", "sent", "failed", "skipped", "replied"];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/u/")) return await unsubscribeRoute(request, env, url);
      if (url.pathname.startsWith("/api/")) return await apiRoute(request, env, url);
      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error(err);
      return json({ error: "server_error", message: String(err && err.message || err) }, 500);
    }
  },
};

/* ------------------------------------------------------------------ API */

async function apiRoute(request, env, url) {
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method;

  if (path === "/api/login" && method === "POST") return login(request, env);
  if (path === "/api/logout" && method === "POST") return logout();
  if (path === "/api/session" && method === "GET") return json({ authed: await isAuthed(request, env) });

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

async function login(request, env) {
  if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) return json({ error: "not_configured" }, 500);
  const { password = "" } = await readJson(request);
  const ok = await safeEqual(String(password), env.ADMIN_PASSWORD, env.SESSION_SECRET);
  if (!ok) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return json({ error: "wrong_password" }, 401);
  }
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const token = `${exp}.${await hmac(env.SESSION_SECRET, "session:" + exp)}`;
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
  const [exp, sig] = m[1].split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return safeEqual(sig, await hmac(env.SESSION_SECRET, "session:" + exp), env.SESSION_SECRET);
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

// Header aliases, matched after lowercasing and removing spaces, "_" and "-".
const FIELDS = {
  company: ["company", "companyname", "organization", "organisation", "name", "الشركة", "اسمالشركة", "الجهة"],
  website: ["website", "url", "site", "web", "homepage", "الموقع", "الموقعالإلكتروني"],
  country: ["country", "hq", "headquarters", "الدولة", "البلد"],
  sector: ["sector", "industry", "vertical", "القطاع", "المجال"],
  contact_name: ["contactname", "contact", "person", "fullname", "recipientname", "اسمالمسؤول", "المسؤول", "جهةالاتصال"],
  contact_role: ["contactrole", "role", "title", "jobtitle", "position", "المنصب", "الوظيفة"],
  email: ["email", "contactemail", "emailaddress", "mail", "recipient", "to", "البريد", "الإيميل", "الايميل", "البريدالإلكتروني"],
  linkedin: ["linkedin", "linkedinurl", "لينكدإن"],
  language: ["language", "lang", "اللغة"],
  subject: ["subject", "emailsubject", "subjectline", "الموضوع", "عنوانالرسالة"],
  body: ["body", "message", "emailbody", "text", "content", "الرسالة", "نصالرسالة"],
  score: ["score", "fitscore", "priority", "rating", "التقييم", "الأولوية"],
  reason: ["reason", "why", "whynow", "rationale", "notes", "signal", "trigger", "السبب", "ملاحظات"],
  source_url: ["source", "sourceurl", "evidence", "link", "المصدر"],
};
const KEY_MAP = (() => {
  const map = {};
  for (const [field, aliases] of Object.entries(FIELDS)) {
    for (const a of aliases) if (!(a in map)) map[a] = field;
  }
  return map;
})();
const normKey = (k) => String(k).toLowerCase().replace(/[\s_\-.]+/g, "");
const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i;

export function normalizeRow(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw || {})) {
    const field = KEY_MAP[normKey(k)];
    if (!field || out[field]) continue;
    const val = v == null ? "" : String(v).trim();
    if (val) out[field] = val;
  }
  // Pull a bare address out of "Name <a@b.com>" or "mailto:".
  if (out.email) {
    const m = out.email.match(/[^\s<>()"',;:]+@[^\s<>()"',;]+\.[a-z]{2,}/i);
    out.email = m ? m[0].toLowerCase() : out.email.toLowerCase();
  }
  if (out.website && !/^https?:\/\//i.test(out.website)) out.website = "https://" + out.website;
  out.domain = domainOf(out.website) || (out.email ? out.email.split("@")[1] : "");
  if (out.score != null) {
    const n = parseFloat(out.score);
    out.score = Number.isFinite(n) ? n : null;
  }
  if (out.body) out.body = out.body.replace(/\r\n/g, "\n").replace(/\\n/g, "\n");
  const errors = [];
  if (!out.company) errors.push("company");
  if (!out.email || !EMAIL_RE.test(out.email)) errors.push("email");
  if (!out.subject) errors.push("subject");
  if (!out.body) errors.push("body");
  return { row: out, errors };
}

function domainOf(website) {
  if (!website) return "";
  try { return new URL(website).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; }
}

async function importRows(request, env, source) {
  const payload = await readJson(request);
  const rows = Array.isArray(payload) ? payload : Array.isArray(payload.rows) ? payload.rows : null;
  if (!rows) return json({ error: "rows_missing" }, 400);
  if (rows.length > MAX_IMPORT_ROWS) return json({ error: "too_many_rows", max: MAX_IMPORT_ROWS }, 400);
  const dry = !!payload.dry;

  const [existing, suppressed, domains] = await Promise.all([
    env.DB.prepare("SELECT email FROM prospects").all(),
    env.DB.prepare("SELECT email FROM suppression").all(),
    env.DB.prepare("SELECT DISTINCT domain FROM prospects WHERE status = 'sent' AND domain IS NOT NULL").all(),
  ]);
  const seen = new Set(existing.results.map((r) => r.email));
  const blocked = new Set(suppressed.results.map((r) => r.email));
  const contactedDomains = new Set(domains.results.map((r) => r.domain));

  const report = [];
  const toInsert = [];
  rows.forEach((raw, i) => {
    const { row, errors } = normalizeRow(raw);
    let state = "add";
    const notes = [];
    if (errors.length) state = "invalid";
    else if (blocked.has(row.email)) state = "suppressed";
    else if (seen.has(row.email)) state = "duplicate";
    if (state === "add" && row.domain && contactedDomains.has(row.domain)) notes.push("domain_contacted");
    if (state === "add") { seen.add(row.email); toInsert.push(row); }
    report.push({ line: i + 1, state, errors, notes, row });
  });

  const summary = {
    total: rows.length,
    add: toInsert.length,
    duplicate: report.filter((r) => r.state === "duplicate").length,
    invalid: report.filter((r) => r.state === "invalid").length,
    suppressed: report.filter((r) => r.state === "suppressed").length,
  };
  if (dry) return json({ dry: true, summary, report });

  const batch = await env.DB.prepare(
    "INSERT INTO batches (filename, source, rows_total, rows_added, rows_skipped) VALUES (?, ?, ?, ?, ?) RETURNING id"
  ).bind(String(payload.filename || "").slice(0, 200) || null, source, rows.length, toInsert.length, rows.length - toInsert.length).first();

  const stmt = env.DB.prepare(`INSERT OR IGNORE INTO prospects
    (batch_id, company, website, domain, country, sector, contact_name, contact_role, email, linkedin, language, subject, body, score, reason, source_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const ops = toInsert.map((r) => stmt.bind(
    batch.id, r.company, r.website || null, r.domain || null, r.country || null, r.sector || null,
    r.contact_name || null, r.contact_role || null, r.email, r.linkedin || null, r.language || null,
    r.subject, r.body, r.score ?? null, r.reason || null, r.source_url || null
  ));
  for (let i = 0; i < ops.length; i += 50) await env.DB.batch(ops.slice(i, i + 50));

  return json({ ok: true, batch_id: batch.id, summary, report: report.filter((r) => r.state !== "add") });
}

/* ----------------------------------------------------------- Prospects */

async function listProspects(env, url) {
  const where = [];
  const args = [];
  const status = url.searchParams.get("status");
  if (status && status !== "all") { where.push("p.status = ?"); args.push(status); }
  const batch = url.searchParams.get("batch");
  if (batch) { where.push("p.batch_id = ?"); args.push(Number(batch)); }
  const q = (url.searchParams.get("q") || "").trim();
  if (q) {
    where.push("(p.company LIKE ? OR p.email LIKE ? OR p.contact_name LIKE ? OR p.sector LIKE ? OR p.country LIKE ?)");
    const like = `%${q}%`;
    args.push(like, like, like, like, like);
  }
  const limit = Math.min(Number(url.searchParams.get("limit")) || 200, 500);
  const offset = Number(url.searchParams.get("offset")) || 0;
  const sql = `SELECT p.*,
      (SELECT COUNT(*) FROM prospects o WHERE o.domain = p.domain AND o.id <> p.id AND o.status = 'sent') AS domain_sent
    FROM prospects p ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY p.batch_id DESC, COALESCE(p.score, -1) DESC, p.id ASC LIMIT ? OFFSET ?`;
  const { results } = await env.DB.prepare(sql).bind(...args, limit, offset).all();
  return json({ prospects: results });
}

async function updateProspect(request, env, id) {
  const body = await readJson(request);
  const editable = ["subject", "body", "email", "contact_name", "contact_role", "status", "company"];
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
  sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')");
  try {
    const row = await env.DB.prepare(`UPDATE prospects SET ${sets.join(", ")} WHERE id = ? RETURNING *`).bind(...args, id).first();
    if (!row) return json({ error: "not_found" }, 404);
    return json({ prospect: row });
  } catch (e) {
    if (String(e.message).includes("UNIQUE")) return json({ error: "email_exists" }, 409);
    throw e;
  }
}

/* --------------------------------------------------------------- Send */

function dailyLimit(env) {
  const n = parseInt(env.DAILY_LIMIT, 10);
  return Number.isFinite(n) && n > 0 ? n : 40;
}

async function sentToday(env) {
  const r = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM prospects WHERE sent_at >= strftime('%Y-%m-%dT00:00:00Z','now')"
  ).first();
  return r.n;
}

async function sendOne(env, url, id) {
  const p = await env.DB.prepare("SELECT * FROM prospects WHERE id = ?").bind(id).first();
  if (!p) return json({ error: "not_found" }, 404);
  if (p.status === "sent") return json({ error: "already_sent", prospect: p }, 409);

  const supp = await env.DB.prepare("SELECT reason FROM suppression WHERE email = ?").bind(p.email).first();
  if (supp) {
    const row = await setStatus(env, id, "skipped", "suppressed: " + supp.reason);
    return json({ error: "suppressed", prospect: row }, 409);
  }
  const limit = dailyLimit(env);
  if ((await sentToday(env)) >= limit) return json({ error: "daily_limit", limit }, 429);

  const dryRun = env.DRY_RUN === "1" || env.DRY_RUN === "true";
  if (!dryRun && (!env.RESEND_API_KEY || !env.FROM_EMAIL)) return json({ error: "email_not_configured" }, 500);

  const origin = env.PUBLIC_URL ? env.PUBLIC_URL.replace(/\/+$/, "") : url.origin;
  const unsubUrl = `${origin}/u/${await unsubToken(env, p.email)}`;
  const msg = buildEmail(env, p, unsubUrl);

  let providerId = null;
  if (dryRun) {
    providerId = "dry-run-" + crypto.randomUUID();
  } else {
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
    if (!res.ok) {
      const errText = (data && (data.message || data.name)) || `HTTP ${res.status}`;
      const row = await setStatus(env, id, "failed", errText);
      return json({ error: "send_failed", message: errText, prospect: row }, 502);
    }
    providerId = data.id || null;
  }

  const row = await env.DB.prepare(`UPDATE prospects SET status = 'sent', error = NULL, provider_id = ?,
      sent_at = strftime('%Y-%m-%dT%H:%M:%SZ','now'), updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')
      WHERE id = ? RETURNING *`).bind(providerId, id).first();
  return json({ ok: true, dry_run: dryRun, prospect: row });
}

async function setStatus(env, id, status, error) {
  return env.DB.prepare(`UPDATE prospects SET status = ?, error = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')
    WHERE id = ? RETURNING *`).bind(status, error, id).first();
}

function isArabic(p) {
  const lang = (p.language || "").toLowerCase();
  if (lang.startsWith("ar") || lang.includes("عرب")) return true;
  if (lang) return false;
  return /[\u0600-\u06FF]/.test(p.subject + p.body);
}

export function buildEmail(env, p, unsubUrl) {
  const ar = isArabic(p);
  const footerText = ar
    ? `إذا كنت لا ترغب في تلقي رسائل منّا، يمكنك إلغاء الاشتراك: ${unsubUrl}`
    : `If you'd rather not hear from us, unsubscribe here: ${unsubUrl}`;
  const text = `${p.body.trim()}\n\n--\n${footerText}\n`;
  const dir = ar ? "rtl" : "ltr";
  const paras = p.body.trim().split(/\n{2,}/).map((para) =>
    `<p style="margin:0 0 14px">${linkify(escapeHtml(para)).replace(/\n/g, "<br>")}</p>`).join("");
  const footerHtml = ar
    ? `إذا كنت لا ترغب في تلقي رسائل منّا، <a href="${escapeHtml(unsubUrl)}" style="color:#76767A">ألغِ الاشتراك</a>.`
    : `If you'd rather not hear from us, <a href="${escapeHtml(unsubUrl)}" style="color:#76767A">unsubscribe</a>.`;
  const html = `<!doctype html><html dir="${dir}"><body style="margin:0;padding:0">
<div dir="${dir}" style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#0A0A0A;max-width:620px;text-align:${ar ? "right" : "left"}">
${paras}
<p style="margin:24px 0 0;font-size:12px;color:#76767A">${footerHtml}</p>
</div></body></html>`;
  const msg = {
    from: env.FROM_EMAIL,
    to: [p.email],
    subject: p.subject,
    text,
    html,
    headers: {
      "List-Unsubscribe": `<${unsubUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
    tags: [{ name: "prospect_id", value: String(p.id) }],
  };
  if (env.REPLY_TO) msg.reply_to = env.REPLY_TO;
  if (env.BCC_EMAIL) msg.bcc = [env.BCC_EMAIL];
  return msg;
}

function linkify(s) {
  return s.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" style="color:#00563B">$1</a>');
}

/* --------------------------------------------------------- Unsubscribe */

async function unsubToken(env, email) {
  const sig = (await hmac(env.SESSION_SECRET, "unsub:" + email)).slice(0, 32);
  return `${b64url(email)}.${sig}`;
}

async function unsubscribeRoute(request, env, url) {
  const token = decodeURIComponent(url.pathname.slice(3));
  const [enc, sig] = token.split(".");
  let email = "";
  try { email = fromB64url(enc || ""); } catch { /* bad token */ }
  const valid = email && sig && env.SESSION_SECRET &&
    await safeEqual(sig, (await hmac(env.SESSION_SECRET, "unsub:" + email)).slice(0, 32), env.SESSION_SECRET);
  if (!valid) return page("Link not valid", "<p>This unsubscribe link is not valid. Reply to the email and we will remove you by hand.</p>", 400);

  if (request.method === "POST") {
    await env.DB.prepare("INSERT OR IGNORE INTO suppression (email, reason) VALUES (?, 'unsubscribed')").bind(email).run();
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
  const counts = await env.DB.prepare("SELECT status, COUNT(*) AS n FROM prospects GROUP BY status").all();
  const by = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of counts.results) by[r.status] = r.n;
  const supp = await env.DB.prepare("SELECT COUNT(*) AS n FROM suppression").first();
  return json({
    by_status: by,
    total: Object.values(by).reduce((a, b) => a + b, 0),
    sent_today: await sentToday(env),
    daily_limit: dailyLimit(env),
    suppressed: supp.n,
    dry_run: env.DRY_RUN === "1" || env.DRY_RUN === "true",
    from: env.FROM_EMAIL || null,
    configured: !!(env.RESEND_API_KEY && env.FROM_EMAIL),
  });
}

async function listBatches(env) {
  const { results } = await env.DB.prepare(`SELECT b.*,
      (SELECT COUNT(*) FROM prospects p WHERE p.batch_id = b.id AND p.status = 'sent') AS sent,
      (SELECT COUNT(*) FROM prospects p WHERE p.batch_id = b.id AND p.status = 'new') AS pending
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
  await env.DB.prepare("INSERT OR REPLACE INTO suppression (email, reason) VALUES (?, ?)").bind(e, String(reason).slice(0, 60)).run();
  await env.DB.prepare("UPDATE prospects SET status = 'skipped', error = 'suppressed: manual' WHERE email = ? AND status = 'new'").bind(e).run();
  return json({ ok: true });
}

async function exportCsv(env, url) {
  const status = url.searchParams.get("status");
  const cols = ["id", "batch_id", "status", "company", "website", "country", "sector", "contact_name", "contact_role",
    "email", "language", "score", "subject", "body", "reason", "source_url", "created_at", "sent_at", "error"];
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
