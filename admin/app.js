"use strict";
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const nf = new Intl.NumberFormat("en");
  const PRIO_AR = { high: "عالية", review: "مراجعة", watch: "مراقبة" };
  const STATUS_AR = { new: "جديد", sent: "مُرسل", failed: "فشل", skipped: "مستبعد", replied: "ردّ", sending: "يُرسل…" };
  const ERR_AR = {
    daily_limit: "وصلت للحد اليومي للإرسال. أكمل غداً أو ارفع DAILY_LIMIT.",
    suppressed: "هذا العنوان في قائمة الإيقاف، فتم استبعاده.",
    already_sent: "أُرسلت هذه الرسالة من قبل.",
    email_not_configured: "الإرسال غير مفعّل بعد: أضف SMTP_USER و SMTP_PASS (بريد Zoho) في إعدادات Vercel.",
    send_failed: "فشل الإرسال",
    bad_email: "الإيميل غير صحيح.",
    email_exists: "هذا الإيميل موجود في القائمة.",
    unauthorized: "انتهت الجلسة، سجّل الدخول من جديد.",
    wrong_password: "الإيميل أو كلمة المرور غير صحيحة.",
    not_configured: "لم يُضبط حساب الأدمن في إعدادات الخادم بعد (ADMIN_EMAIL و ADMIN_PASSWORD).",
    too_many_rows: "الملف فيه أكثر من 1,000 صف.",
    no_email: "لا يوجد إيميل لهذه الشركة. أضفه من نافذة المعاينة أولاً.",
    no_draft: "لا توجد رسالة جاهزة. اكتب الموضوع والنص أولاً.",
    rows_missing: "لم أجد في الملف قائمة شركات.",
  };

  const state = { status: "new", batch: "", priority: "", q: "", rows: [], selected: new Set(), stats: null, current: null, pending: null, sending: false };

  /* ---------------- API */
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      method: opts.method || "GET",
      headers: opts.body ? { "Content-Type": "application/json" } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== "/api/login") { showLogin(); }
    if (!res.ok) {
      const e = new Error(ERR_AR[data.error] || data.message || data.error || `HTTP ${res.status}`);
      e.code = data.error; e.data = data;
      if (data.error === "send_failed" && data.message) e.message = `${ERR_AR.send_failed}: ${data.message}`;
      throw e;
    }
    return data;
  }

  /* ---------------- UI helpers */
  let toastT;
  function toast(msg, bad = false) {
    const t = $("#toast");
    t.textContent = msg;
    t.className = "toast on" + (bad ? " bad" : "");
    clearTimeout(toastT);
    toastT = setTimeout(() => (t.className = "toast"), bad ? 5200 : 2600);
  }

  function confirmBox(title, text, okLabel = "تأكيد") {
    return new Promise((resolve) => {
      const m = $("#confirm");
      $("#cTitle").textContent = title;
      $("#cText").textContent = text;
      $("#cOk").textContent = okLabel;
      m.hidden = false;
      $("#cOk").focus();
      const done = (v) => { m.hidden = true; cleanup(); resolve(v); };
      const onOk = () => done(true);
      const onCancel = () => done(false);
      const onKey = (e) => { if (e.key === "Escape") done(false); };
      const cancels = $$("[data-cancel]", m);
      $("#cOk").addEventListener("click", onOk);
      cancels.forEach((b) => b.addEventListener("click", onCancel));
      document.addEventListener("keydown", onKey);
      function cleanup() {
        $("#cOk").removeEventListener("click", onOk);
        cancels.forEach((b) => b.removeEventListener("click", onCancel));
        document.removeEventListener("keydown", onKey);
      }
    });
  }

  const fmtDate = (s) => s ? new Date(s).toLocaleString("ar-SA-u-nu-latn", { dateStyle: "medium", timeStyle: "short" }) : "";

  /* ---------------- Auth */
  function showLogin() {
    $("#app").hidden = true;
    $("#login").hidden = false;
    ($("#loginEmail").value ? $("#pw") : $("#loginEmail")).focus();
  }
  async function boot() {
    const { authed, email } = await api("/api/session");
    if (!authed) return showLogin();
    $("#logout").title = email || "";
    $("#login").hidden = true;
    $("#app").hidden = false;
    route();
    refreshStats();
    loadBatches();
  }
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#loginErr").textContent = "";
    const btn = e.submitter || $("#loginForm button");
    btn.disabled = true;
    try {
      await api("/api/login", { method: "POST", body: { email: $("#loginEmail").value, password: $("#pw").value } });
      $("#pw").value = "";
      boot();
    } catch (err) { $("#loginErr").textContent = err.message; }
    finally { btn.disabled = false; }
  });
  $("#logout").addEventListener("click", async () => { await api("/api/logout", { method: "POST" }); showLogin(); });

  /* ---------------- Routing */
  function route() {
    const tab = (location.hash || "#list").slice(1);
    const view = ["list", "upload", "batches", "suppression"].includes(tab) ? tab : "list";
    $$(".view").forEach((v) => (v.hidden = v.dataset.view !== view));
    $$(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === view));
    if (view === "list") loadList();
    if (view === "batches") loadBatches();
    if (view === "suppression") loadSuppression();
  }
  window.addEventListener("hashchange", () => { if (!$("#app").hidden) route(); });

  /* ---------------- Stats */
  async function refreshStats() {
    const s = await api("/api/stats");
    state.stats = s;
    const pct = Math.min(100, (s.sent_today / s.daily_limit) * 100);
    $("#stats").innerHTML = `
      <div class="stat today"><b>${nf.format(s.sent_today)} <small>/ ${nf.format(s.daily_limit)}</small></b><span>أُرسل اليوم</span><div class="meter"><i style="width:${pct}%"></i></div></div>
      <div class="stat"><b>${nf.format(s.by_status.new)}</b><span>بانتظار الإرسال${s.no_email ? ` · ${nf.format(s.no_email)} بلا إيميل` : ""}</span></div>
      <div class="stat"><b>${nf.format(s.by_status.sent)}</b><span>مُرسل إجمالاً</span></div>
      <div class="stat"><b>${nf.format(s.by_status.replied)}</b><span>ردّوا</span></div>
      <div class="stat"><b>${nf.format(s.by_status.failed + s.by_status.skipped)}</b><span>فشل أو مستبعد</span></div>`;
    const banner = $("#banner");
    if (s.dry_run) { banner.hidden = false; banner.innerHTML = "<b>وضع التجربة مفعّل:</b> الإرسال يُسجَّل فقط ولا تخرج أي رسالة فعلاً (DRY_RUN=1)."; }
    else if (!s.configured) { banner.hidden = false; banner.innerHTML = "<b>الإرسال غير مفعّل:</b> أضف SMTP_USER و SMTP_PASS (بريد Zoho) في إعدادات Vercel."; }
    else banner.hidden = true;
  }

  /* ---------------- List */
  let searchT;
  $("#statusSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    state.status = b.dataset.status;
    $$("#statusSeg button").forEach((x) => x.classList.toggle("on", x === b));
    loadList();
  });
  $("#batchSel").addEventListener("change", (e) => { state.batch = e.target.value; loadList(); });
  $("#prioSel").addEventListener("change", (e) => { state.priority = e.target.value; loadList(); });
  $("#search").addEventListener("input", (e) => { clearTimeout(searchT); searchT = setTimeout(() => { state.q = e.target.value; loadList(); }, 250); });

  async function loadList() {
    const p = new URLSearchParams({ status: state.status, limit: "500" });
    if (state.batch) p.set("batch", state.batch);
    if (state.priority) p.set("priority", state.priority);
    if (state.q) p.set("q", state.q);
    $("#exportLink").href = "/api/export.csv?status=" + state.status;
    const { prospects } = await api("/api/prospects?" + p);
    state.rows = prospects;
    state.selected = new Set([...state.selected].filter((id) => prospects.some((r) => r.id === id)));
    renderRows();
  }

  const canSend = (r) => (r.status === "new" || r.status === "failed") && !!r.email;

  function rowHtml(r) {
    const site = r.website ? `<a href="${esc(r.website)}" target="_blank" rel="noopener" dir="ltr">${esc(r.domain || r.website)}</a>` : "";
    const meta = [r.country, r.sector].filter(Boolean).map(esc).join(" · ");
    const flag = r.domain_sent > 0 ? `<span class="flag">سبق مراسلة نفس الشركة</span>` : "";
    const ok = canSend(r);
    const prio = r.priority ? `<span class="prio ${esc(r.priority)}">${esc(PRIO_AR[r.priority] || r.priority)}</span>` : "";
    const emailCell = r.email ? `<span class="em">${esc(r.email)}</span>`
      : `<span class="flag">لا يوجد إيميل</span>${r.contact_url ? ` <a class="link small" href="${esc(r.contact_url)}" target="_blank" rel="noopener">صفحة التواصل</a>` : ""}`;
    const hint = r.next_action || r.reason || (r.body || "").slice(0, 140);
    return `<div class="row${state.selected.has(r.id) ? " sel" : ""}" data-id="${r.id}">
      <label class="cb"><input type="checkbox" ${state.selected.has(r.id) ? "checked" : ""} ${ok ? "" : "disabled"} aria-label="تحديد ${esc(r.company)}"></label>
      <div class="co"><b dir="auto">${esc(r.company)}${r.score != null ? `<span class="score">${esc(r.score)}</span>` : ""}${prio}</b><small>${site}${site && meta ? " · " : ""}${meta}</small>${flag}</div>
      <div class="ct"><span dir="auto">${esc(r.contact_name || "—")}</span><small dir="auto">${esc(r.contact_role || "")}</small>${emailCell}</div>
      <div class="sj" data-open title="فتح التفاصيل"><span dir="auto">${esc(r.subject || "بدون رسالة")}</span><small dir="auto">${esc(hint)}</small></div>
      <div class="stc"><span class="pill ${r.status}" title="${esc(r.error || (r.sent_at ? fmtDate(r.sent_at) : ""))}">${STATUS_AR[r.status] || r.status}</span></div>
      <div class="acts">
        <button class="btn ghost sm" data-open type="button">معاينة</button>
        ${ok ? `<button class="btn primary sm" data-send type="button">إرسال</button>` : ""}
      </div>
    </div>`;
  }

  function renderRows() {
    const rows = state.rows;
    $("#rows").innerHTML = rows.map(rowHtml).join("");
    const empty = $("#empty");
    empty.hidden = rows.length > 0;
    if (!rows.length) {
      empty.innerHTML = state.status === "new" && !state.q && !state.batch
        ? `لا توجد شركات بانتظار الإرسال. <a class="link" href="#upload">ارفع ملف اليوم</a>`
        : "لا توجد نتائج.";
    }
    updateBulk();
  }

  function updateBulk() {
    const sendable = state.rows.filter(canSend);
    const n = state.selected.size;
    $("#selCount").textContent = n ? `${nf.format(n)} محدد` : "";
    $("#bulkSend").disabled = !n || state.sending;
    $("#bulkSkip").disabled = !n || state.sending;
    $("#bulkSend").textContent = n ? `إرسال المحدد (${nf.format(n)})` : "إرسال المحدد";
    const all = $("#selAll");
    all.disabled = !sendable.length;
    all.checked = sendable.length > 0 && sendable.every((r) => state.selected.has(r.id));
    all.indeterminate = n > 0 && !all.checked;
  }

  $("#selAll").addEventListener("change", (e) => {
    const sendable = state.rows.filter(canSend);
    if (e.target.checked) sendable.forEach((r) => state.selected.add(r.id));
    else state.selected.clear();
    renderRows();
  });

  $("#rows").addEventListener("click", async (e) => {
    const row = e.target.closest(".row"); if (!row) return;
    const id = Number(row.dataset.id);
    if (e.target.matches(".cb input")) {
      e.target.checked ? state.selected.add(id) : state.selected.delete(id);
      row.classList.toggle("sel", e.target.checked);
      updateBulk();
      return;
    }
    if (e.target.closest("[data-send]")) {
      const r = state.rows.find((x) => x.id === id);
      const ok = await confirmBox("إرسال الرسالة؟", `إلى ${r.contact_name ? r.contact_name + " · " : ""}${r.email} (${r.company})`, "إرسال");
      if (ok) await sendIds([id]);
      return;
    }
    if (e.target.closest("[data-open]")) openDrawer(id);
  });

  function patchRow(p) {
    const i = state.rows.findIndex((r) => r.id === p.id);
    if (i < 0) return;
    state.rows[i] = { ...state.rows[i], ...p };
    const el = $(`.row[data-id="${p.id}"]`);
    if (el) el.outerHTML = rowHtml(state.rows[i]);
  }

  async function sendIds(ids) {
    state.sending = true; updateBulk();
    let sent = 0, failed = 0, stopped = null;
    for (const id of ids) {
      const el = $(`.row[data-id="${id}"] .pill`);
      if (el) { el.className = "pill sending"; el.textContent = STATUS_AR.sending; }
      try {
        const { prospect } = await api(`/api/prospects/${id}/send`, { method: "POST" });
        patchRow(prospect); sent++;
        state.selected.delete(id);
      } catch (err) {
        if (err.data && err.data.prospect) patchRow(err.data.prospect);
        else { const r = state.rows.find((x) => x.id === id); if (r) patchRow(r); }
        if (err.code === "daily_limit" || err.code === "email_not_configured" || err.code === "unauthorized") { stopped = err.message; break; }
        failed++;
        if (ids.length === 1) toast(err.message, true);
      }
      if (ids.length > 1) await new Promise((r) => setTimeout(r, 650)); // stay under the provider's rate limit
    }
    state.sending = false;
    await refreshStats();
    if (state.status === "new") setTimeout(loadList, 900); else updateBulk();
    if (stopped) toast(stopped, true);
    else if (ids.length > 1 || sent) toast(`أُرسل ${nf.format(sent)}${failed ? ` · فشل ${nf.format(failed)}` : ""}`, failed > 0);
    return { sent, failed };
  }

  $("#bulkSend").addEventListener("click", async () => {
    const ids = state.rows.filter((r) => state.selected.has(r.id)).map((r) => r.id);
    const s = state.stats;
    const left = s ? s.daily_limit - s.sent_today : ids.length;
    const note = ids.length > left ? ` المتبقي من حد اليوم ${nf.format(Math.max(0, left))} فقط، وسيتوقف الإرسال عنده.` : "";
    const ok = await confirmBox(`إرسال ${nf.format(ids.length)} رسالة؟`, `ستُرسل كل رسالة كما هي في القائمة، واحدة تلو الأخرى.${note}`, "إرسال");
    if (ok) sendIds(ids);
  });

  $("#bulkSkip").addEventListener("click", async () => {
    const ids = [...state.selected];
    for (const id of ids) await api(`/api/prospects/${id}`, { method: "PATCH", body: { status: "skipped" } });
    state.selected.clear();
    toast(`استُبعدت ${nf.format(ids.length)} شركة`);
    loadList(); refreshStats();
  });

  /* ---------------- Drawer */
  const COMP_AR = { saudi_intent: "نية السوق السعودي", team_fit: "ملاءمة الفريق", execution_gap: "فجوة التنفيذ", payment_capacity: "القدرة على الدفع", contact_access: "سهولة الوصول" };
  const link = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener" dir="ltr">${esc(t || u)}</a>`;
  function briefHtml(r) {
    let b = {};
    try { b = r.brief ? JSON.parse(r.brief) : {}; } catch { b = {}; }
    const sig = b.signal || {}, a = b.assessment || {};
    const out = [];
    if (r.error) out.push(`<div class="b-block"><div class="err">${esc(r.error)}</div></div>`);
    if (r.next_action) out.push(`<div class="b-block next"><span class="b-k">الخطوة التالية</span><div dir="auto">${esc(r.next_action)}</div></div>`);
    if (sig.title_ar || sig.facts_ar || r.reason) {
      out.push(`<div class="b-block"><span class="b-k">الإشارة${sig.date ? ` · ${esc(sig.date)}` : ""}</span>
        <b dir="auto">${esc(sig.title_ar || r.reason || "")}</b>${sig.facts_ar ? `<p dir="auto">${esc(sig.facts_ar)}</p>` : ""}</div>`);
    }
    if (b.product_ar) out.push(`<div class="b-block"><span class="b-k">المنتج</span><div dir="auto">${esc(b.product_ar)}</div></div>`);
    const segs = Array.isArray(a.buyer_segments_ar) ? a.buyer_segments_ar : [];
    if (a.hypothesis_ar || a.unknown_ar || segs.length) {
      out.push(`<div class="b-block"><span class="b-k">التقييم</span>
        ${a.hypothesis_ar ? `<p><span class="mute">الفرضية:</span> ${esc(a.hypothesis_ar)}</p>` : ""}
        ${segs.length ? `<p><span class="mute">الشرائح:</span> ${segs.map(esc).join("، ")}</p>` : ""}
        ${a.unknown_ar ? `<p><span class="mute">غير المعروف:</span> ${esc(a.unknown_ar)}</p>` : ""}</div>`);
    }
    if (a.components && typeof a.components === "object") {
      out.push(`<div class="b-block"><span class="b-k">مكوّنات الدرجة${a.score != null ? ` · ${esc(a.score)}` : ""}</span><div class="comps">` +
        Object.entries(a.components).map(([k, v]) => `<span><em>${esc(COMP_AR[k] || k)}</em><b>${esc(v)}</b></span>`).join("") + `</div></div>`);
    }
    const sources = Array.isArray(sig.sources) ? sig.sources : (r.source_url ? [{ url: r.source_url }] : []);
    const links = [];
    sources.forEach((x) => x && x.url && links.push(`<li>${link(x.url)}${x.evidence_ar ? ` <span class="mute">· ${esc(x.evidence_ar)}</span>` : ""}${x.published_on ? ` <span class="mute">· ${esc(x.published_on)}</span>` : ""}</li>`));
    if (r.contact_url) links.push(`<li>${link(r.contact_url)} <span class="mute">· صفحة التواصل</span></li>`);
    if (r.linkedin) links.push(`<li>${link(r.linkedin, "LinkedIn")}</li>`);
    if (links.length) out.push(`<div class="b-block"><span class="b-k">المصادر</span><ul class="srcs">${links.join("")}</ul></div>`);
    if (b.offer) {
      const o = b.offer;
      const dl = Array.isArray(o.deliverables_ar) ? o.deliverables_ar : [];
      out.push(`<div class="b-block"><span class="b-k">العرض المقترح</span><div><span dir="ltr">${esc(o.name_en || o.offer_id)}</span>${o.proposed_fee_usd ? ` · $${nf.format(o.proposed_fee_usd)}` : ""}${o.business_days ? ` · ${esc(o.business_days)} يوم عمل` : ""}</div>
        ${dl.length ? `<p class="mute">${dl.map(esc).join("، ")}</p>` : ""}</div>`);
    }
    return out.join("");
  }

  function openDrawer(id) {
    const r = state.rows.find((x) => x.id === id); if (!r) return;
    state.current = r;
    $("#dTitle").textContent = r.company;
    $("#dMeta").innerHTML = [r.website ? `<a href="${esc(r.website)}" target="_blank" rel="noopener" dir="ltr">${esc(r.domain || r.website)}</a>` : "",
      esc(r.country), esc(r.sector), r.score != null ? `التقييم ${esc(r.score)}` : "", `${STATUS_AR[r.status]}${r.sent_at ? " " + fmtDate(r.sent_at) : ""}`]
      .filter(Boolean).join(" · ");
    $("#dBrief").innerHTML = briefHtml(r);
    $("#dName").value = r.contact_name || "";
    $("#dRole").value = r.contact_role || "";
    $("#dEmail").value = r.email;
    $("#dSubject").value = r.subject || "";
    $("#dBody").value = r.body || "";
    $("#dNotes").value = r.notes || "";
    $("#dStatus").value = "";
    $("#dErr").textContent = "";
    const locked = r.status === "sent";
    ["#dName", "#dRole", "#dEmail", "#dSubject", "#dBody"].forEach((s) => ($(s).readOnly = locked));
    $("#dSave").hidden = locked;
    $("#dSend").hidden = !(r.status === "new" || r.status === "failed");
    $("#drawer").hidden = false;
    $("#drawer .drawer-body").scrollTop = 0;
    $("#drawer [data-close].btn").focus({ preventScroll: true });
  }
  function closeDrawer() { $("#drawer").hidden = true; state.current = null; }
  $$("#drawer [data-close]").forEach((b) => b.addEventListener("click", closeDrawer));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#drawer").hidden && $("#confirm").hidden) closeDrawer(); });

  function drawerChanges() {
    const r = state.current, ch = {};
    const map = { contact_name: "#dName", contact_role: "#dRole", email: "#dEmail", subject: "#dSubject", body: "#dBody", notes: "#dNotes" };
    for (const [k, s] of Object.entries(map)) {
      const v = $(s).value.trim();
      if (v === (r[k] || "").trim()) continue;
      if (k === "email" && !v) continue; // an address can be corrected, not removed
      ch[k] = v;
    }
    return ch;
  }
  async function saveDrawer() {
    const ch = drawerChanges();
    if (!Object.keys(ch).length) return state.current;
    const { prospect } = await api(`/api/prospects/${state.current.id}`, { method: "PATCH", body: ch });
    patchRow(prospect);
    state.current = state.rows.find((r) => r.id === prospect.id) || prospect;
    return prospect;
  }
  $("#dSave").addEventListener("click", async () => {
    $("#dErr").textContent = "";
    try { await saveDrawer(); toast("تم الحفظ"); } catch (err) { $("#dErr").textContent = err.message; }
  });
  $("#dSend").addEventListener("click", async () => {
    $("#dErr").textContent = "";
    try {
      const p = await saveDrawer();
      const ok = await confirmBox("إرسال الرسالة؟", `إلى ${p.email} (${p.company})`, "إرسال");
      if (!ok) return;
      closeDrawer();
      await sendIds([p.id]);
    } catch (err) { $("#dErr").textContent = err.message; }
  });
  $("#dStatus").addEventListener("change", async (e) => {
    if (!e.target.value) return;
    try {
      const { prospect } = await api(`/api/prospects/${state.current.id}`, { method: "PATCH", body: { status: e.target.value } });
      patchRow(prospect); closeDrawer(); refreshStats();
      toast(`الحالة الآن: ${STATUS_AR[prospect.status]}`);
    } catch (err) { $("#dErr").textContent = err.message; }
  });
  $("#dDelete").addEventListener("click", async () => {
    const r = state.current;
    const ok = await confirmBox("حذف الشركة من القائمة؟", `${r.company} · ${r.email}. لا يمكن التراجع عن الحذف.`, "حذف");
    if (!ok) return;
    await api(`/api/prospects/${r.id}`, { method: "DELETE" });
    closeDrawer(); loadList(); refreshStats(); toast("حُذفت");
  });

  /* ---------------- Upload */
  // RFC 4180 CSV parser with quoted fields, escaped quotes and line breaks inside quotes.
  function parseCSV(text) {
    text = text.replace(/^\uFEFF/, "");
    const first = text.split(/\r?\n/, 1)[0] || "";
    const count = (ch) => (first.match(new RegExp(ch === "\t" ? "\t" : "\\" + ch, "g")) || []).length;
    const delim = [",", ";", "\t"].reduce((a, b) => (count(b) > count(a) ? b : a), ",");
    const rows = []; let row = [], field = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else if (c === '"') q = true;
      else if (c === delim) { row.push(field); field = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field); field = "";
        if (row.some((v) => v.trim() !== "")) rows.push(row);
        row = [];
      } else field += c;
    }
    row.push(field);
    if (row.some((v) => v.trim() !== "")) rows.push(row);
    if (rows.length < 2) return [];
    const head = rows[0].map((h) => h.trim());
    return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
  }

  // Returns the request body for /api/import: { report } for a radar file, { rows } otherwise.
  function parseFile(name, text) {
    const t = text.replace(/^\uFEFF/, "").trim();
    if (/\.json$/i.test(name) || t.startsWith("[") || t.startsWith("{")) {
      const data = JSON.parse(t);
      if (data && !Array.isArray(data) && Array.isArray(data.opportunities)) return { report: data, count: data.opportunities.length };
      const rows = Array.isArray(data) ? data : data.companies || data.rows || data.prospects || data.data || data.items || [data];
      return { rows, count: rows.length };
    }
    const rows = parseCSV(text);
    return { rows, count: rows.length };
  }

  async function preview(name, text) {
    let parsed;
    try { parsed = parseFile(name, text); } catch (err) { return toast("تعذّرت قراءة الملف: " + err.message, true); }
    if (!parsed.count) return toast("الملف فارغ أو ليس فيه شركات.", true);
    const { count, ...payload } = parsed;
    try {
      const res = await api("/api/import", { method: "POST", body: { filename: name, ...payload, dry: true } });
      state.pending = { name, payload };
      renderPreview(name, res);
    } catch (err) { toast(err.message, true); }
  }

  const STATE_AR = { add: "سيُضاف", update: "تحديث", duplicate: "مكرر", invalid: "ناقص", suppressed: "موقوف" };
  const FIELD_AR = { company: "الشركة", email: "الإيميل", subject: "الموضوع", body: "النص", opportunity_id: "المعرّف" };
  const NOTE_AR = { no_email: "بلا إيميل", domain_contacted: "سبقت مراسلة الشركة", status_sent: "أُرسلت سابقاً", status_replied: "ردّت سابقاً", status_skipped: "مستبعدة" };
  function renderPreview(name, res) {
    const s = res.summary, m = res.meta || {};
    $("#pvTitle").textContent = name;
    const parts = [];
    if (m.report_date) parts.push(`تقرير ${m.report_date}`);
    parts.push(`${nf.format(s.total)} شركة`, `${nf.format(s.add)} جديدة`);
    if (s.update) parts.push(`${nf.format(s.update)} تحديث`);
    if (s.no_email) parts.push(`${nf.format(s.no_email)} بلا إيميل`);
    if (s.duplicate) parts.push(`${nf.format(s.duplicate)} مكرر`);
    if (s.invalid) parts.push(`${nf.format(s.invalid)} ناقص`);
    if (s.suppressed) parts.push(`${nf.format(s.suppressed)} في قائمة الإيقاف`);
    $("#pvSummary").textContent = parts.join(" · ");
    const n = s.add + s.update;
    $("#pvConfirm").disabled = !n;
    $("#pvConfirm").textContent = !n ? "لا يوجد جديد"
      : s.update && s.add ? `إضافة ${nf.format(s.add)} وتحديث ${nf.format(s.update)}`
      : s.update ? `تحديث ${nf.format(s.update)} شركة` : `إضافة ${nf.format(s.add)} شركة للقائمة`;
    const order = { invalid: 0, add: 1, update: 2, duplicate: 3, suppressed: 4 };
    const rows = [...res.report].sort((a, b) => order[a.state] - order[b.state] || (b.row.score ?? -1) - (a.row.score ?? -1) || a.line - b.line);
    $("#pvRows").innerHTML = `<div class="pv head"><span>#</span><span>الحالة</span><span>الشركة</span><span>الإيميل</span><span>الموضوع</span></div>` +
      rows.map((r) => {
        let st = STATE_AR[r.state];
        if (r.state === "invalid") st += ": " + r.errors.map((f) => FIELD_AR[f] || f).join("، ");
        const notes = r.notes.map((x) => NOTE_AR[x]).filter(Boolean).join(" · ");
        const prio = r.row.priority ? `<span class="prio ${esc(r.row.priority)}">${esc(PRIO_AR[r.row.priority] || r.row.priority)}</span>` : "";
        const score = r.row.score != null ? `<span class="score">${esc(r.row.score)}</span>` : "";
        return `<div class="pv"><span class="mute">${r.line}</span><span class="st ${r.state}">${esc(st)}${notes ? `<small>${esc(notes)}</small>` : ""}</span>` +
          `<span dir="auto">${esc(r.row.company || "—")}${score}${prio}</span><span class="em">${esc(r.row.email || "—")}</span><span dir="auto">${esc(r.row.subject || "—")}</span></div>`;
      }).join("");
    $("#preview").hidden = false;
    $("#preview").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  $("#pvCancel").addEventListener("click", () => { state.pending = null; $("#preview").hidden = true; $("#file").value = ""; });
  $("#pvConfirm").addEventListener("click", async () => {
    if (!state.pending) return;
    const btn = $("#pvConfirm"); btn.disabled = true;
    try {
      const res = await api("/api/import", { method: "POST", body: { filename: state.pending.name, ...state.pending.payload } });
      const s = res.summary;
      toast([s.add ? `أُضيفت ${nf.format(s.add)}` : "", s.update ? `حُدّثت ${nf.format(s.update)}` : ""].filter(Boolean).join(" · "));
      state.pending = null; $("#preview").hidden = true; $("#file").value = ""; $("#pasteBox").value = "";
      await loadBatches();
      state.batch = String(res.batch_id); $("#batchSel").value = state.batch;
      state.status = "all"; $$("#statusSeg button").forEach((x) => x.classList.toggle("on", x.dataset.status === "all"));
      refreshStats();
      location.hash = "#list";
    } catch (err) { toast(err.message, true); btn.disabled = false; }
  });

  async function readFile(file) {
    if (!file) return;
    if (/\.xlsx?$/i.test(file.name)) return toast("احفظ ملف Excel بصيغة CSV ثم ارفعه.", true);
    preview(file.name, await file.text());
  }
  const drop = $("#drop");
  $("#file").addEventListener("change", (e) => readFile(e.target.files[0]));
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("#file").click(); } });
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => readFile(e.dataTransfer.files[0]));
  $("#pasteBtn").addEventListener("click", () => {
    const t = $("#pasteBox").value;
    if (t.trim()) preview(`لصق ${new Date().toLocaleDateString("en-CA")}`, t);
  });

  /* ---------------- Batches */
  async function loadBatches() {
    const { batches } = await api("/api/batches");
    const sel = $("#batchSel"), cur = sel.value;
    sel.innerHTML = `<option value="">كل الملفات</option>` + batches.map((b) =>
      `<option value="${b.id}">${esc(fmtDate(b.created_at))} · ${esc(b.filename || "ملف")} (${b.rows_added + (b.rows_updated || 0)})</option>`).join("");
    sel.value = state.batch || cur;
    $("#batchRows").style.setProperty("--cols", 6);
    $("#batchRows").innerHTML = `<div class="srow head"><span>التاريخ</span><span>الملف</span><span>الصفوف</span><span>جديد / تحديث</span><span>أُرسل</span><span>متبقٍ</span></div>` +
      (batches.length ? batches.map((b) => `<div class="srow"><span>${esc(fmtDate(b.created_at))}</span><span dir="auto">${esc(b.filename || "—")}${b.source === "api" ? ' <span class="mute">(آلي)</span>' : ""}</span><span>${b.rows_total}</span><span>${b.rows_added} / ${b.rows_updated || 0}</span><span>${b.sent}</span><span>${b.pending}</span></div>`).join("")
        : `<div class="srow"><span class="mute">لم يُرفع أي ملف بعد.</span></div>`);
  }

  /* ---------------- Suppression */
  async function loadSuppression() {
    const { suppression } = await api("/api/suppression");
    const R = { unsubscribed: "ألغى الاشتراك", manual: "يدوي", bounced: "ارتداد" };
    $("#suppRows").style.setProperty("--cols", 4);
    $("#suppRows").innerHTML = `<div class="srow head"><span>الإيميل</span><span>السبب</span><span>التاريخ</span><span></span></div>` +
      (suppression.length ? suppression.map((s) => `<div class="srow"><span dir="ltr" style="text-align:right">${esc(s.email)}</span><span>${esc(R[s.reason] || s.reason)}</span><span>${esc(fmtDate(s.created_at))}</span><span><button class="btn ghost sm" data-unsupp="${esc(s.email)}" type="button">إزالة</button></span></div>`).join("")
        : `<div class="srow"><span class="mute">القائمة فارغة.</span></div>`);
  }
  $("#suppForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/suppression", { method: "POST", body: { email: $("#suppEmail").value } });
      $("#suppEmail").value = ""; loadSuppression(); refreshStats(); toast("أُضيف لقائمة الإيقاف");
    } catch (err) { toast(err.message, true); }
  });
  $("#suppRows").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-unsupp]"); if (!b) return;
    const ok = await confirmBox("إزالة من قائمة الإيقاف؟", `${b.dataset.unsupp} سيصبح قابلاً للمراسلة من جديد.`, "إزالة");
    if (!ok) return;
    await api("/api/suppression/" + encodeURIComponent(b.dataset.unsupp), { method: "DELETE" });
    loadSuppression(); refreshStats();
  });

  boot().catch((err) => toast(err.message, true));
})();
