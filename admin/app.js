"use strict";
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const nf = new Intl.NumberFormat("en");
  const pct = (x, d = 1) => `${(x * 100).toFixed(d).replace(/\.0$/, "")}%`;
  const PRIO_AR = { high: "عالية", review: "مراجعة", watch: "مراقبة" };
  const STAGE_AR = {
    discovered: "فرصة مكتشفة", approved: "معتمدة للتواصل", scheduled: "مجدولة", sending: "يُرسل…", sent: "تم الإرسال", replied: "وصل رد",
    meeting: "اجتماع", proposal: "عرض تجاري", won: "عميل فعلي", dnc: "ممنوع التواصل",
  };
  const HAND_STAGES = ["discovered", "replied", "meeting", "proposal", "won", "dnc"];
  const REPLY_AR = { interested: "مهتم", not_now: "ليس الآن", not_interested: "غير مهتم", referral: "إحالة", auto_reply: "رد آلي", unsubscribe: "طلب إيقاف", bounced: "ارتداد" };
  const GRADE_AR = { A: "A", B: "B", C: "C", watch: "مراقبة" };
  const GRADE_TIP = { A: "إيميل المؤسس أو صاحب القرار", B: "إيميل مسؤول التوسع أو الشراكات", C: "إيميل قسم الشراكات أو تطوير الأعمال", watch: "مراقبة فقط" };
  const TRACK_AR = { global: "عالمي", regional: "إقليمي", saudi: "سعودي" };
  const WINDOW_AR = { morning: "صباحية", afternoon: "ظهرية" };
  const PROBLEM_AR = { weekend: "عطلة نهاية أسبوع", outside_window: "خارج نافذتي الإرسال", past: "وقت مضى", clash: "يتعارض مع رسالة أخرى", daily_limit: "اليوم مكتمل حسب الحد اليومي" };
  const NOTE_REASON_AR = { no_time: "لم يحدد الرادار موعداً", no_date: "الموعد بلا تاريخ", no_timezone: "المنطقة الزمنية للمستلم غير مؤكدة", uncertain_words: "الموعد غير مؤكد في الرادار", bad_date: "تاريخ غير صحيح", empty: "لا توجد خطوة تالية" };
  const ERR_AR = {
    daily_limit: "وصلت للحد اليومي للإرسال. أكمل غداً أو ارفع الحد من تبويب الجدولة.",
    suppressed: "هذه الجهة في قائمة منع التواصل، فانتقلت إلى ممنوع التواصل.",
    already_sent: "أُرسلت هذه الرسالة من قبل.",
    not_approved: "اعتمد الرسالة أولاً.",
    bad_stage: "لا يمكن تنفيذ هذا الإجراء في المرحلة الحالية.",
    email_not_configured: "الإرسال غير مفعّل بعد: أضف SMTP_USER و SMTP_PASS (بريد Zoho) في إعدادات Vercel.",
    send_failed: "فشل الإرسال",
    bad_email: "الإيميل غير صحيح.",
    bad_value: "القيمة غير صحيحة.",
    email_exists: "هذا الإيميل مستخدم لشركة أخرى في القائمة.",
    unauthorized: "انتهت الجلسة، سجّل الدخول من جديد.",
    wrong_password: "الإيميل أو كلمة المرور غير صحيحة.",
    not_configured: "لم يُضبط حساب الأدمن في إعدادات الخادم بعد (ADMIN_EMAIL و ADMIN_PASSWORD).",
    too_many_rows: "الملف فيه أكثر من 1,000 صف.",
    no_email: "لا يوجد إيميل لهذه الشركة. أضفه أولاً.",
    no_draft: "لا توجد رسالة جاهزة. اكتب الموضوع والنص أولاً.",
    no_timezone: "حدد المنطقة الزمنية للمستلم أولاً.",
    past_time: "هذا الوقت مضى.",
    bad_time: "الوقت غير صحيح.",
    no_slot: "لم أجد موعداً مناسباً خلال الشهرين القادمين.",
    no_test_address: "لا يوجد بريد لإرسال التجربة إليه.",
    rows_missing: "لم أجد في الملف قائمة شركات.",
  };

  const state = { stage: "ready", filters: {}, q: "", rows: [], selected: new Set(), stats: null, current: null, pending: null, busy: false };

  /* ---------------- API */
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      method: opts.method || "GET",
      headers: opts.body ? { "Content-Type": "application/json" } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== "/api/login") showLogin();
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
    toastT = setTimeout(() => (t.className = "toast"), bad ? 5600 : 2800);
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

  const fmtDate = (s) => s ? new Date(s).toLocaleString("ar-SA-u-nu-latn-ca-gregory", { dateStyle: "medium", timeStyle: "short" }) : "";
  const flag = (cc) => /^[A-Z]{2}$/i.test(cc || "") ? String.fromCodePoint(...cc.toUpperCase().split("").map((c) => 0x1f1a5 + c.charCodeAt(0))) : "";
  const cityOf = (tz) => tz ? tz.split("/").pop().replace(/_/g, " ") : "";
  function zoned(utc, tz, withDay = true) {
    try {
      const o = { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: true };
      if (withDay) Object.assign(o, { weekday: "long", day: "numeric", month: "long" });
      return new Date(utc).toLocaleString("ar-SA-u-nu-latn-ca-gregory", o);
    } catch { return ""; }
  }
  const timeOnly = (utc, tz) => { try { return new Date(utc).toLocaleTimeString("en-US", { timeZone: tz, hour: "2-digit", minute: "2-digit" }); } catch { return ""; } };
  // "الثلاثاء 22 ديسمبر · 🇪🇪 Tallinn 09:45 AM / 🇸🇦 الرياض 10:45 AM"
  function bothTimes(utc, tz, cc) {
    if (!utc) return "";
    const zone = tz || "Asia/Riyadh";
    const day = new Date(utc).toLocaleDateString("ar-SA-u-nu-latn-ca-gregory", { timeZone: zone, weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const local = zone === "Asia/Riyadh" ? "" : `${flag(cc)} ${esc(cityOf(zone))} <b dir="ltr">${timeOnly(utc, zone)}</b> / `;
    return `<span class="tt">${esc(day)} · ${local}🇸🇦 الرياض <b dir="ltr">${timeOnly(utc, "Asia/Riyadh")}</b></span>`;
  }
  const toLocalInput = (utc, tz) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(utc)).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  };
  const gradeBadge = (g) => g ? `<span class="grade g-${esc(g)}" title="${esc(GRADE_TIP[g] || "")}">${esc(GRADE_AR[g] || g)}</span>` : "";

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
    loadFacets();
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
  const VIEWS = ["list", "schedule", "campaign", "upload", "reports", "suppression"];
  function route() {
    const tab = (location.hash || "#list").slice(1);
    const view = VIEWS.includes(tab) ? tab : "list";
    $$(".view").forEach((v) => (v.hidden = v.dataset.view !== view));
    $$(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === view));
    if (view === "list") loadList();
    if (view === "schedule") loadSchedule();
    if (view === "campaign") loadCampaign();
    if (view === "reports") loadBatches();
    if (view === "suppression") loadSuppression();
  }
  window.addEventListener("hashchange", () => { if (!$("#app").hidden) route(); });

  /* ---------------- Stats */
  async function refreshStats() {
    const s = await api("/api/stats");
    state.stats = s;
    const lim = Math.min(100, (s.sent_today / s.daily_limit) * 100);
    const next = s.next_scheduled ? `التالية ${esc(fmtDate(s.next_scheduled.scheduled_at))}` : "لا شيء مجدول";
    $("#stats").innerHTML = `
      <div class="stat today"><b>${nf.format(s.sent_today)} <small>/ ${nf.format(s.daily_limit)}</small></b><span>أُرسل اليوم</span><div class="meter"><i style="width:${lim}%"></i></div></div>
      <a class="stat" href="#list" data-goto="ready"><b>${nf.format(s.ready)}</b><span>جاهزة للاعتماد${s.no_email ? ` · ${nf.format(s.no_email)} بلا إيميل` : ""}</span></a>
      <a class="stat" href="#schedule"><b>${nf.format(s.by_stage.scheduled)}</b><span>${s.paused ? '<em class="warn">الإرسال المجدول موقوف</em>' : next}</span></a>
      <a class="stat" href="#schedule"><b>${nf.format(s.manual)}</b><span>تحتاج جدولة يدوية</span></a>
      <a class="stat" href="#list" data-goto="pipeline"><b>${nf.format(s.by_stage.replied + s.by_stage.meeting + s.by_stage.proposal + s.by_stage.won)}</b><span>ردود واجتماعات وعروض</span></a>`;
    const banner = $("#banner");
    const msgs = [];
    if (s.dry_run) msgs.push("<b>وضع التجربة مفعّل:</b> الإرسال يُسجَّل فقط ولا تخرج أي رسالة فعلاً (DRY_RUN=1).");
    else if (!s.configured) msgs.push("<b>الإرسال غير مفعّل:</b> أضف SMTP_USER و SMTP_PASS (بريد Zoho) في إعدادات Vercel.");
    if (s.paused) msgs.push('<b>الإرسال المجدول موقوف.</b> <a href="#schedule">تشغيله من تبويب الجدولة</a>');
    else if (s.by_stage.scheduled && !(s.scheduler && s.scheduler.healthy)) msgs.push(`<b>المُرسِل التلقائي لا يعمل${s.scheduler && s.scheduler.last_auto_run ? " منذ " + esc(fmtDate(s.scheduler.last_auto_run)) : ""}:</b> الرسائل المجدولة لن تخرج في مواعيدها. <a href="#schedule">التفاصيل</a>`);
    banner.hidden = !msgs.length;
    banner.innerHTML = msgs.join(" · ");
  }
  $("#stats").addEventListener("click", (e) => {
    const a = e.target.closest("[data-goto]"); if (!a) return;
    setStage(a.dataset.goto);
  });

  /* ---------------- Filters */
  async function loadFacets() {
    const f = await api("/api/facets");
    const fill = (sel, list, label) => {
      const cur = sel.value;
      sel.innerHTML = `<option value="">${label}</option>` + list.map((x) => `<option value="${esc(x.v)}">${esc(x.v)} (${x.n})</option>`).join("");
      sel.value = cur;
    };
    fill($("#fSector"), f.sectors, "كل القطاعات");
    fill($("#fCountry"), f.countries.map((c) => ({ ...c, v: c.v })), "كل الدول");
  }
  function setStage(stage) {
    state.stage = stage;
    $$("#stageSeg button").forEach((x) => x.classList.toggle("on", x.dataset.stage === stage));
    state.selected.clear();
    if (location.hash !== "#list") location.hash = "#list"; else loadList();
  }
  $("#stageSeg").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setStage(b.dataset.stage); });
  const FILTERS = { fSector: "sector", fCountry: "country", fGrade: "grade", fTrack: "track", fScore: "min_score", fBatch: "batch" };
  for (const [id, key] of Object.entries(FILTERS)) $("#" + id).addEventListener("change", (e) => { state.filters[key] = e.target.value; loadList(); });
  let searchT;
  $("#search").addEventListener("input", (e) => { clearTimeout(searchT); searchT = setTimeout(() => { state.q = e.target.value; loadList(); }, 250); });

  /* ---------------- List */
  async function loadList() {
    const p = new URLSearchParams({ stage: state.stage, limit: "500" });
    for (const [k, v] of Object.entries(state.filters)) if (v) p.set(k, v);
    if (state.q) p.set("q", state.q);
    $("#exportLink").href = "/api/export.csv" + (["ready", "pipeline", "all"].includes(state.stage) ? "" : "?stage=" + state.stage);
    const { prospects } = await api("/api/prospects?" + p);
    state.rows = prospects;
    state.selected = new Set([...state.selected].filter((id) => prospects.some((r) => r.id === id)));
    renderRows();
  }

  function stageCell(r) {
    let sub = "";
    if (r.stage === "scheduled" && r.scheduled_at) sub = `<small>${esc(zoned(r.scheduled_at, r.timezone || "Asia/Riyadh"))}${r.send_window ? " · " + WINDOW_AR[r.send_window] : ""}</small>`;
    else if (r.stage === "approved") sub = `<small>${r.error ? `<span class="bad">${esc(r.error)}</span>` : "بلا موعد"}</small>`;
    else if (r.stage === "discovered" && r.suggested_at && r.schedule_mode === "suggested") sub = `<small>مقترح: ${esc(zoned(r.suggested_at, r.timezone || "Asia/Riyadh"))}</small>`;
    else if (r.sent_at && ["sent", "replied"].includes(r.stage)) sub = `<small>${esc(fmtDate(r.sent_at))}</small>`;
    const reply = r.reply_category ? `<span class="rtag r-${esc(r.reply_category)}">${esc(REPLY_AR[r.reply_category] || r.reply_category)}</span>` : "";
    return `<span class="pill ${esc(r.stage)}">${esc(STAGE_AR[r.stage] || r.stage)}</span>${reply}${sub}`;
  }

  function rowHtml(r) {
    const site = r.website ? `<a href="${esc(r.website)}" target="_blank" rel="noopener" dir="ltr">${esc(r.domain || r.website)}</a>` : "";
    const meta = [r.country ? `${flag(r.country)} ${esc(r.country)}` : "", esc(r.sector), r.track ? esc(TRACK_AR[r.track] || r.track) : ""].filter(Boolean).join(" · ");
    const warn = r.domain_sent > 0 ? `<span class="flag">سبق مراسلة نفس الشركة</span>` : "";
    const prio = r.priority ? `<span class="prio ${esc(r.priority)}">${esc(PRIO_AR[r.priority] || r.priority)}</span>` : "";
    const emailCell = r.email ? `<span class="em">${esc(r.email)}</span>`
      : `<span class="flag">لا يوجد إيميل</span>${r.contact_url ? ` <a class="link small" href="${esc(r.contact_url)}" target="_blank" rel="noopener">صفحة التواصل</a>` : ""}`;
    const hint = r.next_action || r.reason || (r.body || "").slice(0, 140);
    const edited = r.edited ? ` <span class="mute small">(معدلة)</span>` : "";
    const canApprove = r.stage === "discovered" && r.email && r.subject && r.body;
    return `<div class="row${state.selected.has(r.id) ? " sel" : ""}" data-id="${r.id}">
      <label class="cb"><input type="checkbox" ${state.selected.has(r.id) ? "checked" : ""} aria-label="تحديد ${esc(r.company)}"></label>
      <div class="co"><b dir="auto">${esc(r.company)}${r.score != null ? `<span class="score">${esc(r.score)}</span>` : ""}${prio}</b><small>${site}${site && meta ? " · " : ""}${meta}</small>${warn}</div>
      <div class="ct"><span dir="auto">${gradeBadge(r.email_grade)} ${esc(r.contact_name || "—")}</span><small dir="auto">${esc(r.contact_role || "")}</small>${emailCell}</div>
      <div class="sj" data-open title="فتح التفاصيل"><span dir="auto">${esc(r.subject || "بدون رسالة")}${edited}</span><small dir="auto">${esc(hint)}</small></div>
      <div class="stc">${stageCell(r)}</div>
      <div class="acts">
        <button class="btn ghost sm" data-open type="button">فتح</button>
        ${canApprove ? `<button class="btn primary sm" data-approve type="button">اعتماد</button>` : ""}
      </div>
    </div>`;
  }

  const EMPTY_AR = {
    ready: `لا توجد فرص جاهزة للاعتماد. <a class="link" href="#upload">ارفع ملف الرادار</a>`,
    scheduled: "لا توجد رسائل مجدولة.",
    dnc: "لا توجد جهات ممنوعة.",
  };
  function renderRows() {
    const rows = state.rows;
    $("#rows").innerHTML = rows.map(rowHtml).join("");
    const empty = $("#empty");
    empty.hidden = rows.length > 0;
    if (!rows.length) empty.innerHTML = (!state.q && !Object.values(state.filters).some(Boolean) && EMPTY_AR[state.stage]) || "لا توجد نتائج.";
    updateBulk();
  }

  function updateBulk() {
    const n = state.selected.size;
    const sel = state.rows.filter((r) => state.selected.has(r.id));
    $("#selCount").textContent = n ? `${nf.format(n)} محدد` : "حدّد فرصاً لتنفيذ إجراء جماعي";
    const any = (fn) => sel.some(fn);
    $("#bApprove").disabled = state.busy || !any((r) => r.stage === "discovered");
    $("#bSchedule").disabled = state.busy || !any((r) => r.stage === "approved" || r.stage === "scheduled");
    $("#bUnapprove").disabled = state.busy || !any((r) => r.stage === "approved" || r.stage === "scheduled");
    $("#bSend").disabled = state.busy || !any((r) => r.stage === "approved" || r.stage === "scheduled");
    $("#bStage").disabled = state.busy || !n;
    $("#bApprove").textContent = n ? `اعتماد (${nf.format(sel.filter((r) => r.stage === "discovered").length)})` : "اعتماد";
    $("#bulkbar").classList.toggle("on", n > 0);
    const all = $("#selAll");
    all.disabled = !state.rows.length;
    all.checked = state.rows.length > 0 && state.rows.every((r) => state.selected.has(r.id));
    all.indeterminate = n > 0 && !all.checked;
  }

  $("#selAll").addEventListener("change", (e) => {
    if (e.target.checked) state.rows.forEach((r) => state.selected.add(r.id));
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
    if (e.target.closest("[data-approve]")) { await runBulk("approve", [id]); return; }
    if (e.target.closest("[data-open]")) openDrawer(id);
  });

  function patchRow(p) {
    const i = state.rows.findIndex((r) => r.id === p.id);
    if (i < 0) return;
    state.rows[i] = { ...state.rows[i], ...p };
    const el = $(`.row[data-id="${p.id}"]`);
    if (el) el.outerHTML = rowHtml(state.rows[i]);
  }

  const ACTION_DONE = { approve: "اعتُمدت", schedule: "جُدولت", unapprove: "أُلغي اعتماد", unschedule: "أُلغيت جدولة", stage: "نُقلت" };
  async function runBulk(action, ids, extra = {}) {
    state.busy = true; updateBulk();
    try {
      const res = await api("/api/bulk", { method: "POST", body: { action, ids, ...extra } });
      res.prospects.forEach(patchRow);
      const ok = res.results.filter((r) => !r.error);
      const bad = res.results.filter((r) => r.error);
      const sched = res.results.filter((r) => r.scheduled || (action === "schedule" && r.scheduled_at)).length;
      let msg = `${ACTION_DONE[action]} ${nf.format(ok.length)}`;
      if (action === "approve" && ok.length) msg += ` · جُدولت تلقائياً ${nf.format(sched)} حسب موعد الرادار، والباقي في قائمة الجدولة اليدوية`;
      if (bad.length) msg += ` · تعذّر ${nf.format(bad.length)}: ${[...new Set(bad.map((b) => ERR_AR[b.error] || b.error))].join("، ")}`;
      toast(msg, bad.length > 0 && !ok.length);
      ids.forEach((id) => state.selected.delete(id));
    } catch (err) { toast(err.message, true); }
    state.busy = false;
    refreshStats();
    setTimeout(loadList, 700);
  }

  $("#bApprove").addEventListener("click", () => runBulk("approve", state.rows.filter((r) => state.selected.has(r.id) && r.stage === "discovered").map((r) => r.id)));
  $("#bSchedule").addEventListener("click", () => runBulk("schedule", state.rows.filter((r) => state.selected.has(r.id) && ["approved", "scheduled"].includes(r.stage)).map((r) => r.id)));
  $("#bUnapprove").addEventListener("click", () => runBulk("unapprove", state.rows.filter((r) => state.selected.has(r.id) && ["approved", "scheduled"].includes(r.stage)).map((r) => r.id)));
  $("#bStage").addEventListener("change", async (e) => {
    const stage = e.target.value; e.target.value = "";
    if (!stage) return;
    const ids = [...state.selected];
    if (stage === "dnc" && !(await confirmBox(`نقل ${nf.format(ids.length)} إلى ممنوع التواصل؟`, "تُلغى أي رسالة مجدولة لها. لإضافتها لقائمة المنع الدائمة استخدم تبويب قائمة المنع.", "نقل"))) return;
    runBulk("stage", ids, { stage });
  });

  async function sendIds(ids) {
    state.busy = true; updateBulk();
    let sent = 0, failed = 0, stopped = null;
    for (const id of ids) {
      const el = $(`.row[data-id="${id}"] .pill`);
      if (el) { el.className = "pill sending"; el.textContent = STAGE_AR.sending; }
      try {
        const { prospect } = await api(`/api/prospects/${id}/send`, { method: "POST" });
        patchRow(prospect); sent++;
        state.selected.delete(id);
      } catch (err) {
        if (err.data && err.data.prospect) patchRow(err.data.prospect);
        if (["daily_limit", "email_not_configured", "unauthorized"].includes(err.code)) { stopped = err.message; break; }
        failed++;
        if (ids.length === 1) toast(err.message, true);
      }
      if (ids.length > 1) await new Promise((r) => setTimeout(r, 900));
    }
    state.busy = false;
    await refreshStats();
    setTimeout(loadList, 700);
    if (stopped) toast(stopped, true);
    else if (ids.length > 1 || sent) toast(`أُرسل ${nf.format(sent)}${failed ? ` · فشل ${nf.format(failed)}` : ""}`, failed > 0);
    return { sent, failed };
  }

  $("#bSend").addEventListener("click", async () => {
    const ids = state.rows.filter((r) => state.selected.has(r.id) && ["approved", "scheduled"].includes(r.stage)).map((r) => r.id);
    const s = state.stats;
    const left = s ? s.daily_limit - s.sent_today : ids.length;
    const note = ids.length > left ? ` المتبقي من حد اليوم ${nf.format(Math.max(0, left))} فقط، وسيتوقف الإرسال عنده.` : "";
    const ok = await confirmBox(`إرسال ${nf.format(ids.length)} رسالة الآن؟`, `تُرسل الرسائل المعتمدة فوراً بدل موعدها، واحدة تلو الأخرى.${note}`, "إرسال");
    if (ok) sendIds(ids);
  });

  /* ---------------- Drawer */
  const COMP_AR = { saudi_intent: "نية السوق السعودي", team_fit: "ملاءمة الفريق", execution_gap: "فجوة التنفيذ", payment_capacity: "القدرة على الدفع", contact_access: "سهولة الوصول" };
  const link = (u, t) => /^https?:\/\//i.test(u || "") ? `<a href="${esc(u)}" target="_blank" rel="noopener" dir="ltr">${esc(t || u)}</a>` : esc(t || u);
  function briefHtml(r) {
    let b = {};
    try { b = r.brief ? JSON.parse(r.brief) : {}; } catch { b = {}; }
    const sig = b.signal || {}, a = b.assessment || {};
    const out = [];
    if (r.next_action) out.push(`<div class="b-block next"><span class="b-k">الخطوة التالية (من الرادار)</span><div dir="auto">${esc(r.next_action)}</div></div>`);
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

  const COMMON_TZ = ["Asia/Riyadh", "Asia/Dubai", "Africa/Cairo", "Europe/London", "Europe/Berlin", "Europe/Paris", "Europe/Amsterdam", "Europe/Stockholm", "Europe/Tallinn", "Europe/Istanbul",
    "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Toronto", "Asia/Singapore", "Asia/Kolkata", "Asia/Tokyo", "Australia/Sydney"];
  function scheduleHtml(r) {
    const tz = r.timezone || "";
    const parts = [];
    if (r.suggested_at) {
      parts.push(`<div class="s-line"><span class="b-k">موعد الرادار المقترح${r.schedule_mode === "manual" ? " (غير مؤكد)" : ""}</span><div>${bothTimes(r.suggested_at, tz, r.country)}${r.suggested_window ? ` <span class="win">${WINDOW_AR[r.suggested_window]}</span>` : ""}</div></div>`);
    } else if (r.schedule_note && r.stage === "discovered") {
      parts.push(`<div class="s-line"><span class="b-k">الموعد</span><span class="mute">${esc(NOTE_REASON_AR[r.schedule_note] || r.schedule_note)}، يدخل قائمة الجدولة اليدوية بعد الاعتماد.</span></div>`);
    }
    if (r.stage === "scheduled" && r.scheduled_at) {
      parts.push(`<div class="s-line on"><span class="b-k">مجدولة للإرسال</span><div>${bothTimes(r.scheduled_at, tz, r.country)}${r.send_window ? ` <span class="win">${WINDOW_AR[r.send_window]}</span>` : ' <span class="win warn">خارج النافذتين</span>'}</div></div>`);
    }
    if (["approved", "scheduled"].includes(r.stage)) {
      const local = r.scheduled_at && tz ? toLocalInput(r.scheduled_at, tz) : r.suggested_at && tz ? toLocalInput(r.suggested_at, tz) : "";
      parts.push(`<div class="s-form">
        <label class="mini"><span>الموعد بتوقيت المستلم</span><input id="sLocal" type="datetime-local" dir="ltr" value="${esc(local)}"></label>
        <label class="mini"><span>المنطقة الزمنية</span><input id="sTz" dir="ltr" list="tzList" value="${esc(tz)}" placeholder="Europe/Berlin"></label>
        <datalist id="tzList">${COMMON_TZ.map((z) => `<option value="${z}">`).join("")}</datalist>
        <button id="sSave" class="btn ghost sm" type="button">حفظ الموعد</button>
        <button id="sAuto" class="btn ghost sm" type="button">أقرب موعد مناسب</button>
        ${r.stage === "scheduled" ? '<button id="sCancel" class="btn ghost sm danger" type="button">إلغاء الجدولة</button>' : ""}
      </div><p id="sWarn" class="warn small"></p>`);
    }
    if (r.stage === "discovered" && tz) parts.push(`<p class="mute small">المنطقة الزمنية للمستلم: <span dir="ltr">${esc(tz)}</span></p>`);
    return parts.join("");
  }

  function fillStageSelect(r) {
    const opts = new Set([r.stage, ...HAND_STAGES]);
    $("#dStage").innerHTML = [...opts].map((s) => `<option value="${s}" ${s === r.stage ? "selected" : ""} ${HAND_STAGES.includes(s) || s === r.stage ? "" : "disabled"}>${esc(STAGE_AR[s] || s)}</option>`).join("");
  }

  function renderDrawer(r) {
    state.current = r;
    $("#dTitle").textContent = r.company;
    $("#dMeta").innerHTML = [r.website ? `<a href="${esc(r.website)}" target="_blank" rel="noopener" dir="ltr">${esc(r.domain || r.website)}</a>` : "",
      r.country ? `${flag(r.country)} ${esc(r.country)}` : "", esc(r.sector), r.score != null ? `التقييم ${esc(r.score)}` : "",
      r.priority ? esc(PRIO_AR[r.priority] || r.priority) : ""].filter(Boolean).join(" · ");
    fillStageSelect(r);
    $("#dGrade").value = r.email_grade || "watch";
    $("#dTrack").value = r.track || "";
    $("#dErrTop").textContent = r.error || "";
    $("#dSchedule").innerHTML = scheduleHtml(r);
    $("#dSchedule").hidden = !$("#dSchedule").innerHTML.trim();
    $("#dBrief").innerHTML = briefHtml(r);
    $("#dName").value = r.contact_name || "";
    $("#dRole").value = r.contact_role || "";
    $("#dEmail").value = r.email || "";
    $("#dSubject").value = r.subject || "";
    $("#dBody").value = r.body || "";
    $("#dNotes").value = r.notes || "";
    $("#dEdited").textContent = r.edited ? "· معدلة عن مسودة الرادار" : "";
    $("#dOrig").hidden = true;
    $("#dOrigBtn").hidden = !(r.original_subject || r.original_body);
    $("#dErr").textContent = "";
    const locked = !["discovered", "approved", "scheduled"].includes(r.stage);
    ["#dSubject", "#dBody", "#dEmail"].forEach((s) => ($(s).readOnly = locked));
    $("#dApprove").hidden = r.stage !== "discovered";
    $("#dApprove").disabled = !(r.email && r.subject && r.body);
    $("#dUnapprove").hidden = !["approved", "scheduled"].includes(r.stage);
    $("#dSend").hidden = !["approved", "scheduled"].includes(r.stage);
    $("#dReplyBox").hidden = !["sent", "replied", "meeting", "proposal", "won", "dnc"].includes(r.stage) && !r.sent_at;
    $("#rDate").value = "";
    loadTimeline(r.id);
  }

  async function openDrawer(id) {
    const r = state.rows.find((x) => x.id === id);
    if (!r) return;
    renderDrawer(r);
    $("#drawer").hidden = false;
    $(".drawer-body").scrollTop = 0;
    $("#drawer [data-close]:not(.drawer-bg)").focus({ preventScroll: true });
  }
  function closeDrawer() { $("#drawer").hidden = true; state.current = null; }
  $$("#drawer [data-close]").forEach((b) => b.addEventListener("click", closeDrawer));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#drawer").hidden && $("#confirm").hidden && $("#pvModal").hidden) closeDrawer(); });

  function updateCurrent(p) {
    patchRow(p);
    if (state.current && state.current.id === p.id) renderDrawer({ ...state.current, ...p });
  }

  const EV_AR = {
    discovered: "اكتُشفت من الرادار", radar_update: "تحديث من الرادار", approved: "اعتُمدت", unapproved: "أُلغي الاعتماد", scheduled: "جُدولت", rescheduled: "تغيّر الموعد",
    unscheduled: "أُلغيت الجدولة", sent: "أُرسلت", send_failed: "تعذّر الإرسال", test_sent: "أُرسلت تجربة", reply: "سُجل رد", reply_deleted: "حُذف رد", stage: "تغيّرت المرحلة",
    suppressed: "أُضيفت لقائمة المنع", edited: "تعديل",
  };
  const DETAIL_AR = { morning: "صباحية", afternoon: "ظهرية", manual: "يدوي", schedule: "من الجدولة", "dry run": "وضع التجربة", "adjusted:": "عُدّل:", "warnings:": "تنبيهات:",
    "edited after approval:": "عُدّلت بعد الاعتماد:", weekend: "عطلة أسبوعية", outside_window: "خارج النافذتين", past: "وقت مضى", clash: "تعارض", daily_limit: "الحد اليومي" };
  const detailAr = (d) => {
    let t = String(d);
    for (const [k, v] of Object.entries(REPLY_AR)) t = t.replace(new RegExp(`(^|[\\s·:])${k}(?=$|[\\s·,])`, "g"), `$1${v}`);
    for (const [k, v] of Object.entries(DETAIL_AR)) t = t.split(k).join(v);
    return t;
  };
  async function loadTimeline(id) {
    const { events, replies, sends } = await api(`/api/prospects/${id}/timeline`);
    if (!state.current || state.current.id !== id) return;
    $("#dReplies").innerHTML = replies.length ? `<ul class="replies">${replies.map((r) => `<li><span class="rtag r-${esc(r.category)}">${esc(REPLY_AR[r.category] || r.category)}</span> <span class="mute">${esc(fmtDate(r.received_at))}</span>${r.note ? `<p dir="auto">${esc(r.note)}</p>` : ""}<button class="link small" data-delreply="${r.id}" type="button">حذف</button></li>`).join("")}</ul>` : `<p class="mute small">لا توجد ردود مسجلة.</p>`;
    const sentList = sends.filter((s) => !s.is_test);
    const sentHtml = sentList.map((s) => `<li class="ev sent"><b>النسخة المرسلة</b> <span class="mute">${esc(fmtDate(s.sent_at))}${s.local_time ? ` · ${esc(s.local_time.replace("T", " "))} بتوقيت المستلم` : ""}${s.dry_run ? " · تجربة" : ""}</span>
      <details><summary dir="auto">${esc(s.subject)}</summary><pre dir="auto">${esc(s.body_text)}</pre></details></li>`).join("");
    $("#dTimeline").innerHTML = sentHtml + events.map((e) => `<li class="ev"><b>${esc(EV_AR[e.type] || e.type)}</b>${e.to_stage && e.from_stage !== e.to_stage ? ` <span class="mute">${esc(STAGE_AR[e.from_stage] || e.from_stage || "")} ← ${esc(STAGE_AR[e.to_stage] || e.to_stage)}</span>` : ""}
      <span class="mute small">${esc(fmtDate(e.created_at))}${e.actor ? " · " + esc(e.actor) : ""}</span>${e.detail ? `<div class="small" dir="auto">${esc(detailAr(e.detail))}</div>` : ""}</li>`).join("");
  }

  async function saveDrawer(extra = {}) {
    const r = state.current;
    const body = { contact_name: $("#dName").value, contact_role: $("#dRole").value, notes: $("#dNotes").value, ...extra };
    if (!$("#dSubject").readOnly) Object.assign(body, { subject: $("#dSubject").value, body: $("#dBody").value });
    if ($("#dEmail").value.trim() && !$("#dEmail").readOnly) body.email = $("#dEmail").value;
    if ($("#dGrade").value !== (r.email_grade || "watch")) body.email_grade = $("#dGrade").value;
    if ($("#dTrack").value !== (r.track || "")) body.track = $("#dTrack").value;
    const res = await api(`/api/prospects/${r.id}`, { method: "PATCH", body });
    updateCurrent(res.prospect);
    if (res.reapprove) toast("تغيّرت الرسالة بعد اعتمادها، فعادت إلى مكتشفة. اعتمدها من جديد.", true);
    return res.prospect;
  }
  $("#dSave").addEventListener("click", async () => {
    $("#dErr").textContent = "";
    try { await saveDrawer(); toast("حُفظ"); refreshStats(); } catch (err) { $("#dErr").textContent = err.message; }
  });
  $("#dStage").addEventListener("change", async (e) => {
    const r = state.current, stage = e.target.value;
    if (stage === r.stage) return;
    if (stage === "dnc" && !(await confirmBox("نقل إلى ممنوع التواصل؟", "تُلغى أي رسالة مجدولة لهذه الجهة.", "نقل"))) { e.target.value = r.stage; return; }
    try {
      const res = await api(`/api/prospects/${r.id}`, { method: "PATCH", body: { stage } });
      updateCurrent(res.prospect); refreshStats(); toast(`المرحلة الآن: ${STAGE_AR[stage]}`);
    } catch (err) { e.target.value = r.stage; toast(err.message, true); }
  });
  $("#dApprove").addEventListener("click", async () => {
    $("#dErr").textContent = "";
    try {
      await saveDrawer();
      const res = await api(`/api/prospects/${state.current.id}/approve`, { method: "POST" });
      updateCurrent(res.prospect); refreshStats();
      toast(res.scheduled ? "اعتُمدت وجُدولت حسب موعد الرادار" : "اعتُمدت، وهي الآن في قائمة الجدولة اليدوية");
    } catch (err) { $("#dErr").textContent = err.message; if (err.data && err.data.prospect) updateCurrent(err.data.prospect); }
  });
  $("#dUnapprove").addEventListener("click", async () => {
    try {
      const res = await api(`/api/prospects/${state.current.id}/unapprove`, { method: "POST" });
      updateCurrent(res.prospect); refreshStats(); toast("أُلغي الاعتماد");
    } catch (err) { $("#dErr").textContent = err.message; }
  });
  $("#dSend").addEventListener("click", async () => {
    const r = state.current;
    $("#dErr").textContent = "";
    const ok = await confirmBox("إرسال الرسالة الآن؟", `إلى ${r.contact_name ? r.contact_name + " · " : ""}${r.email} (${r.company})${r.scheduled_at ? "، بدل موعدها المجدول" : ""}`, "إرسال");
    if (!ok) return;
    $("#dSend").disabled = true;
    try {
      const res = await api(`/api/prospects/${r.id}/send`, { method: "POST" });
      updateCurrent(res.prospect); refreshStats();
      toast(res.dry_run ? "سُجلت (وضع التجربة)" : "أُرسلت");
    } catch (err) {
      $("#dErr").textContent = err.message;
      if (err.data && err.data.prospect) updateCurrent(err.data.prospect);
    } finally { $("#dSend").disabled = false; }
  });
  $("#dDelete").addEventListener("click", async () => {
    const r = state.current;
    const ok = await confirmBox("حذف الفرصة؟", `${r.company}. يُحذف سجلها الزمني وردودها، وتبقى رسائلها المرسلة محسوبة في الإحصاءات. لا يمكن التراجع.`, "حذف");
    if (!ok) return;
    await api(`/api/prospects/${r.id}`, { method: "DELETE" });
    closeDrawer(); loadList(); refreshStats(); toast("حُذفت");
  });

  // Schedule controls inside the drawer
  $("#dSchedule").addEventListener("click", async (e) => {
    const r = state.current; if (!r) return;
    const warn = $("#sWarn");
    try {
      let res;
      if (e.target.id === "sSave") {
        const local = $("#sLocal").value, timezone = $("#sTz").value.trim();
        if (!local) return;
        res = await api(`/api/prospects/${r.id}/schedule`, { method: "POST", body: { local, timezone } });
      } else if (e.target.id === "sAuto") {
        res = await api(`/api/prospects/${r.id}/schedule`, { method: "POST", body: { timezone: $("#sTz").value.trim() || undefined } });
      } else if (e.target.id === "sCancel") {
        res = await api(`/api/prospects/${r.id}/schedule`, { method: "DELETE" });
      } else return;
      updateCurrent(res.prospect); refreshStats();
      const w = (res.warnings || []).map((x) => PROBLEM_AR[x] || (x.startsWith("holiday:") ? "عطلة رسمية: " + x.slice(8) : x));
      toast(e.target.id === "sCancel" ? "أُلغيت الجدولة" : "حُفظ الموعد");
      if (w.length && $("#sWarn")) $("#sWarn").textContent = "تنبيه: " + w.join("، ") + ". الموعد محفوظ كما اخترته.";
    } catch (err) { if (warn) warn.textContent = err.message; else toast(err.message, true); }
  });

  // Original draft
  $("#dOrigBtn").addEventListener("click", () => {
    const r = state.current, box = $("#dOrig");
    if (!box.hidden) { box.hidden = true; return; }
    box.innerHTML = `<span class="b-k">المسودة الأصلية من الرادار</span><b dir="auto">${esc(r.original_subject || "")}</b><pre dir="auto">${esc(r.original_body || "")}</pre>
      ${!$("#dSubject").readOnly && r.edited ? '<button id="dRestore" class="btn ghost sm" type="button">استعادة المسودة الأصلية في المحرر</button>' : ""}`;
    box.hidden = false;
  });
  $("#dOrig").addEventListener("click", (e) => {
    if (e.target.id !== "dRestore") return;
    $("#dSubject").value = state.current.original_subject || "";
    $("#dBody").value = state.current.original_body || "";
    toast("استُعيدت في المحرر. اضغط حفظ لاعتمادها.");
  });

  // Preview with signature
  $("#dPreview").addEventListener("click", async () => {
    const r = state.current;
    try {
      if (!$("#dSubject").readOnly && ($("#dSubject").value !== (r.subject || "") || $("#dBody").value !== (r.body || ""))) await saveDrawer();
      const p = await api(`/api/prospects/${r.id}/preview`);
      $("#pvmMeta").innerHTML = `<dt>من</dt><dd dir="ltr">${esc(p.from)}</dd><dt>إلى</dt><dd dir="ltr">${esc(p.to || "—")}</dd><dt>الموضوع</dt><dd dir="auto">${esc(p.subject)}</dd>`;
      $("#pvmFrame").srcdoc = `<!doctype html><meta charset="utf-8"><body style="margin:16px;background:#fff">${p.html}</body>`;
      $("#pvModal").hidden = false;
    } catch (err) { $("#dErr").textContent = err.message; }
  });
  $$("[data-pvclose]").forEach((b) => b.addEventListener("click", () => ($("#pvModal").hidden = true)));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#pvModal").hidden) $("#pvModal").hidden = true; });

  $("#dTest").addEventListener("click", async () => {
    const r = state.current;
    try {
      if (!$("#dSubject").readOnly && ($("#dSubject").value !== (r.subject || "") || $("#dBody").value !== (r.body || ""))) await saveDrawer();
      const res = await api(`/api/prospects/${r.id}/test`, { method: "POST" });
      toast(`أُرسلت تجربة إلى ${res.to}${res.dry_run ? " (وضع التجربة)" : ""}. لا تُحسب في الإحصاءات.`);
      loadTimeline(r.id);
    } catch (err) { $("#dErr").textContent = err.message; }
  });

  // Replies
  $("#replyForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const r = state.current;
    const category = $("#rCat").value;
    if (!category) return;
    const domain = $("#rDomain").checked;
    if (category === "unsubscribe" || domain) {
      const what = domain ? `نطاق ${r.domain || ""} كاملاً` : r.email || r.company;
      if (!(await confirmBox("إضافة لقائمة المنع؟", `سيُمنع التواصل مع ${what} وتُلغى أي رسائل مجدولة. لا يُعاد فتح التواصل تلقائياً.`, "تسجيل ومنع"))) return;
    }
    try {
      const body = { category, note: $("#rNote").value };
      if ($("#rDate").value) body.received_at = new Date($("#rDate").value).toISOString();
      if (domain) body.suppress = "domain";
      const res = await api(`/api/prospects/${r.id}/replies`, { method: "POST", body });
      $("#rCat").value = ""; $("#rNote").value = ""; $("#rDomain").checked = false;
      updateCurrent(res.prospect); refreshStats();
      toast("سُجل الرد" + (res.suppressed ? " وأُضيف لقائمة المنع" : ""));
    } catch (err) { toast(err.message, true); }
  });
  $("#dReplies").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-delreply]"); if (!b) return;
    if (!(await confirmBox("حذف هذا الرد؟", "لا يغيّر الحذف قائمة المنع ولا المرحلة.", "حذف"))) return;
    const res = await api(`/api/replies/${b.dataset.delreply}`, { method: "DELETE" });
    updateCurrent(res.prospect);
  });

  /* ---------------- Scheduling view */
  async function loadSchedule() {
    const [{ settings }, sched, manual] = await Promise.all([
      api("/api/settings"),
      api("/api/prospects?stage=scheduled&limit=500"),
      api("/api/prospects?stage=manual&limit=500"),
    ]);
    $("#pauseAll").checked = settings.paused;
    $("#dailyLimit").value = settings.daily_limit;
    const s = state.stats || await api("/api/stats");
    const lr = s.scheduler && s.scheduler.last_run;
    const split = sched.prospects.reduce((a, r) => { a[r.send_window || "other"] = (a[r.send_window || "other"] || 0) + 1; return a; }, {});
    const sch = s.scheduler || {};
    const VIA_AR = { auto: "تلقائي", manual: "يدوي من اللوحة" };
    let runner;
    if (!sch.configured) runner = '<b class="warn">المُرسِل التلقائي غير مضبوط (CRON_SECRET).</b> المواعيد محفوظة، لكن لن تُرسل تلقائياً حتى يُضبط. راجع admin/README.md.';
    else if (!sch.last_auto_run) runner = '<b class="warn">المُرسِل التلقائي لم يتصل أبداً،</b> فالرسائل المجدولة لن تخرج في مواعيدها. اضبط خدمة التشغيل كل 5 دقائق (راجع admin/README.md).';
    else if (!sch.healthy) runner = `<b class="warn">المُرسِل التلقائي لم يتصل منذ ${esc(fmtDate(sch.last_auto_run))}،</b> فالرسائل المجدولة لن تخرج في مواعيدها.`;
    else runner = `المُرسِل التلقائي يعمل (آخر اتصال ${esc(fmtDate(sch.last_auto_run))}).`;
    $("#schedStatus").innerHTML = [
      settings.paused ? '<b class="warn">الإرسال المجدول موقوف الآن.</b>' : "",
      runner,
      lr ? `آخر تشغيل (${VIA_AR[lr.via] || "تلقائي"}) ${esc(fmtDate(lr.at))}: أُرسل ${lr.sent}${lr.rescheduled ? `، أُعيدت جدولة ${lr.rescheduled}` : ""}${lr.failed ? `، فشل ${lr.failed}` : ""}.` : "",
      `التوزيع: صباحية ${split.morning || 0} · ظهرية ${split.afternoon || 0}${split.other ? ` · خارج النافذتين ${split.other}` : ""}.`,
    ].filter(Boolean).join(" ");
    $("#schedCount").textContent = `(${nf.format(sched.prospects.length)})`;
    $("#manualCount").textContent = `(${nf.format(manual.prospects.length)})`;
    state.schedRows = [...sched.prospects, ...manual.prospects];
    $("#schedRows").innerHTML = sched.prospects.length ? sched.prospects.map((r) => `<div class="srow" data-id="${r.id}">
        <span><b dir="auto">${esc(r.company)}</b> ${gradeBadge(r.email_grade)}<small class="mute" dir="ltr">${esc(r.email || "")}</small></span>
        <span>${bothTimes(r.scheduled_at, r.timezone, r.country)}</span>
        <span>${r.send_window ? `<span class="win">${WINDOW_AR[r.send_window]}</span>` : '<span class="win warn">خارج النافذتين</span>'}</span>
        <span class="acts"><button class="btn ghost sm" data-sopen type="button">تعديل</button><button class="btn ghost sm" data-scancel type="button">إلغاء</button></span></div>`).join("")
      : `<div class="srow"><span class="mute">لا توجد رسائل مجدولة.</span></div>`;
    $("#manualRows").innerHTML = manual.prospects.length ? manual.prospects.map((r) => `<div class="srow" data-id="${r.id}">
        <span><b dir="auto">${esc(r.company)}</b> ${gradeBadge(r.email_grade)}<small class="mute">${r.country ? flag(r.country) + " " + esc(r.country) : ""}${r.timezone ? ` · <span dir="ltr">${esc(r.timezone)}</span>` : ' · <span class="warn">منطقة زمنية غير مؤكدة</span>'}</small></span>
        <span>${r.error ? `<span class="bad small">${esc(r.error)}</span>` : r.suggested_at ? `<small class="mute">اقتراح غير مؤكد:</small> ${bothTimes(r.suggested_at, r.timezone, r.country)}` : `<small class="mute">${esc(NOTE_REASON_AR[r.schedule_note] || "بلا موعد")}</small>`}${r.next_action ? `<small class="mute clamp" dir="auto">${esc(r.next_action)}</small>` : ""}</span>
        <span></span>
        <span class="acts"><button class="btn ghost sm" data-sauto="morning" type="button">صباحية</button><button class="btn ghost sm" data-sauto="afternoon" type="button">ظهرية</button><button class="btn ghost sm" data-sopen type="button">موعد محدد</button></span></div>`).join("")
      : `<div class="srow"><span class="mute">لا شيء ينتظر الجدولة اليدوية.</span></div>`;
  }
  $("[data-view=schedule]").addEventListener("click", async (e) => {
    const row = e.target.closest(".srow[data-id]"); if (!row) return;
    const id = Number(row.dataset.id);
    try {
      if (e.target.closest("[data-sopen]")) {
        const r = (state.schedRows || []).find((x) => x.id === id);
        if (r) { state.rows = [r, ...state.rows.filter((x) => x.id !== id)]; openDrawer(id); }
        return;
      }
      if (e.target.closest("[data-scancel]")) { await api(`/api/prospects/${id}/schedule`, { method: "DELETE" }); toast("أُلغيت الجدولة، وهي الآن في القائمة اليدوية"); }
      const w = e.target.closest("[data-sauto]");
      if (w) { const res = await api(`/api/prospects/${id}/schedule`, { method: "POST", body: { window: w.dataset.sauto } }); toast("جُدولت: " + zoned(res.scheduled_at, res.timezone)); }
      refreshStats(); loadSchedule();
    } catch (err) { toast(err.message, true); }
  });
  $("#pauseAll").addEventListener("change", async (e) => {
    const paused = e.target.checked;
    if (paused === false || await confirmBox("إيقاف كل الإرسال المجدول؟", "تبقى المواعيد محفوظة، ولا يُرسل شيء حتى تعيد التشغيل. الرسائل التي يفوتها موعدها تُنقل لأقرب موعد مناسب بعد التشغيل.", "إيقاف")) {
      await api("/api/settings", { method: "POST", body: { paused } });
      toast(paused ? "أُوقف الإرسال المجدول" : "عاد الإرسال المجدول للعمل");
      await refreshStats(); loadSchedule();
    } else e.target.checked = false;
  });
  $("#dailyLimit").addEventListener("change", async (e) => {
    try {
      await api("/api/settings", { method: "POST", body: { daily_limit: Number(e.target.value) } });
      toast("حُفظ الحد اليومي"); refreshStats();
    } catch (err) { toast(err.message, true); }
  });
  $("#runNow").addEventListener("click", async () => {
    if (!(await confirmBox("تشغيل الإرسال المستحق الآن؟", "تُرسل فقط الرسائل المجدولة التي حان موعدها، كما يفعل المُرسِل التلقائي.", "تشغيل"))) return;
    try {
      const r = await api("/api/schedule/run", { method: "POST" });
      toast(r.paused ? "الإرسال المجدول موقوف" : `أُرسل ${r.sent}${r.rescheduled ? ` · أُعيدت جدولة ${r.rescheduled}` : ""}${r.failed ? ` · فشل ${r.failed}` : ""}`);
      refreshStats(); loadSchedule();
    } catch (err) { toast(err.message, true); }
  });

  /* ---------------- Road to 100 + analytics */
  const DIM_AR = { sector: "القطاع", country: "الدولة", grade: "جودة الإيميل", window: "نافذة الإرسال", weekday: "يوم الأسبوع", score: "درجة الرادار", track: "مسار التوسع" };
  const KEY_AR = {
    grade: GRADE_AR, window: WINDOW_AR, track: TRACK_AR,
    weekday: { Sun: "الأحد", Mon: "الاثنين", Tue: "الثلاثاء", Wed: "الأربعاء", Thu: "الخميس", Fri: "الجمعة", Sat: "السبت" },
  };
  const FUNNEL_AR = { sent: "رسالة", replied: "رد", meeting: "اجتماع", proposal: "عرض تجاري", won: "عميل" };
  async function loadCampaign() {
    const { road, analytics, funnel, settings } = await api("/api/campaign");
    $("#road").innerHTML = `
      <div class="road-top"><div><span class="b-k">حملة أول ${nf.format(road.target)} رسالة</span><b class="big">${pct(road.progress, 0)}</b></div>
        <div class="road-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${road.target}" aria-valuenow="${road.sent}"><i style="width:${Math.min(100, road.progress * 100)}%"></i></div></div>
      <div class="road-nums">
        <div><b>${nf.format(road.sent)}</b><span>أُرسل</span></div>
        <div><b>${nf.format(road.remaining)}</b><span>متبقٍ</span></div>
        <div><b>${pct(road.reply_rate)}</b><span>نسبة الرد</span></div>
        <div><b>${nf.format(road.positive)}</b><span>ردود إيجابية</span></div>
        <div><b>${nf.format(road.negative)}</b><span>ردود سلبية</span></div>
        <div><b>${nf.format(road.unsubscribe)}</b><span>طلبات إيقاف</span></div>
      </div>
      <p class="mute small">منها ${nf.format(road.baseline.sent)} رسالة قبل اللوحة و${nf.format(road.system.sent)} من اللوحة. لا تُحسب المتابعات ولا رسائل التجربة ولا الفرص غير المرسلة.</p>`;
    const f = $("#baseForm");
    for (const k of ["target", "baseline_sent", "baseline_replies", "baseline_positive", "baseline_negative", "baseline_unsubscribe"]) f.elements[k].value = settings[k];
    const top = funnel[0].n || 1;
    $("#funnel").innerHTML = `<h3>مسار التحويل</h3>` + funnel.map((s, i) => `<div class="f-step"><span>${FUNNEL_AR[s.stage]}</span><div class="f-bar"><i style="width:${(s.n / top) * 100}%"></i></div><b>${nf.format(s.n)}</b><small class="mute">${i ? pct(funnel[i - 1].n ? s.n / funnel[i - 1].n : 0) : ""}</small></div>`).join("");
    const total = road.system.sent;
    $("#analytics").innerHTML = total ? Object.entries(analytics).map(([dim, rows]) => `<div class="an-card"><h3>${DIM_AR[dim]}</h3>
      <div class="an-row head"><span></span><span>أُرسل</span><span>ردود</span><span>نسبة الرد</span></div>
      ${rows.map((g) => `<div class="an-row"><span dir="auto">${esc((KEY_AR[dim] && KEY_AR[dim][g.key]) || (g.key === "—" ? "غير محدد" : g.key))}</span><span>${g.sent}</span><span>${g.replies}${g.positive ? ` <small class="pos">(${g.positive} إيجابي)</small>` : ""}</span><span class="rate"><i style="width:${g.rate * 100}%"></i><em>${pct(g.rate)}</em></span></div>`).join("")}</div>`).join("")
      : `<p class="empty">لا توجد رسائل مرسلة من اللوحة بعد. تظهر التحليلات بعد أول إرسال.</p>`;
  }
  $("#baseForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, Number(v)]));
    try { await api("/api/settings", { method: "POST", body }); toast("حُفظت"); loadCampaign(); } catch (err) { toast(err.message, true); }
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

  async function previewFile(name, text) {
    let parsed;
    try { parsed = parseFile(name, text); } catch (err) { return toast("تعذّرت قراءة الملف: " + err.message, true); }
    if (!parsed.count) return toast("الملف فارغ أو ليس فيه شركات.", true);
    const { count, ...payload } = parsed;
    try {
      const res = await api("/api/import", { method: "POST", body: { filename: name, ...payload, dry: true } });
      state.pending = { name, payload };
      $("#importResult").hidden = true;
      renderPreview(name, res);
    } catch (err) { toast(err.message, true); }
  }

  const STATE_AR = { add: "جديدة", update: "تحديث", duplicate: "مكررة", invalid: "ناقصة", excluded: "مستبعدة" };
  const FIELD_AR = { company: "الشركة", email: "الإيميل", subject: "الموضوع", body: "النص", opportunity_id: "المعرّف" };
  const NOTE_AR = {
    no_email: "بلا إيميل", domain_contacted: "سبقت مراسلة الشركة", in_file: "مكررة داخل الملف", same_domain: "نفس نطاق شركة موجودة",
    suppressed_email: "الإيميل في قائمة المنع", suppressed_domain: "النطاق في قائمة المنع", suppressed_company: "الشركة في قائمة المنع", dnc: "ممنوع التواصل",
    manual_schedule: "جدولة يدوية", stage_sent: "أُرسلت سابقاً", stage_replied: "ردّت سابقاً", stage_approved: "معتمدة", stage_scheduled: "مجدولة",
  };
  function countsHtml(s) {
    const c = [["new", "جديدة", s.new], ["updated", "محدّثة", s.updated], ["duplicate", "مكررة", s.duplicate], ["excluded", "مستبعدة", s.excluded], ["invalid", "ناقصة", s.invalid]];
    return c.map(([k, l, n]) => `<div class="cnt ${k}"><b>${nf.format(n || 0)}</b><span>${l}</span></div>`).join("") +
      `<div class="cnt"><b>${nf.format(s.suggested || 0)}</b><span>بموعد مقترح</span></div>`;
  }
  function renderPreview(name, res) {
    const s = res.summary, m = res.meta || {};
    $("#pvTitle").textContent = name;
    $("#pvSummary").textContent = [m.report_id, m.report_date ? `تقرير ${m.report_date}` : "", `${nf.format(s.total)} فرصة`, s.no_email ? `${nf.format(s.no_email)} بلا إيميل` : ""].filter(Boolean).join(" · ");
    $("#pvCounts").innerHTML = countsHtml(s);
    const n = s.new + s.updated;
    $("#pvConfirm").disabled = !n;
    $("#pvConfirm").textContent = !n ? "لا يوجد جديد" : `استيراد (${nf.format(s.new)} جديدة، ${nf.format(s.updated)} تحديث)`;
    const order = { invalid: 0, add: 1, update: 2, duplicate: 3, excluded: 4 };
    const rows = [...res.report].sort((a, b) => order[a.state] - order[b.state] || (b.row.score ?? -1) - (a.row.score ?? -1) || a.line - b.line);
    $("#pvRows").innerHTML = `<div class="pv head"><span>#</span><span>النتيجة</span><span>الشركة</span><span>الإيميل</span><span>الموعد المقترح</span></div>` +
      rows.map((r) => {
        let st = STATE_AR[r.state];
        if (r.state === "invalid") st += ": " + r.errors.map((f) => FIELD_AR[f] || f).join("، ");
        const notes = r.notes.map((x) => NOTE_AR[x]).filter(Boolean).join(" · ");
        const prio = r.row.priority ? `<span class="prio ${esc(r.row.priority)}">${esc(PRIO_AR[r.row.priority] || r.row.priority)}</span>` : "";
        const score = r.row.score != null ? `<span class="score">${esc(r.row.score)}</span>` : "";
        const when = r.row.suggested_at ? bothTimes(r.row.suggested_at, r.row.timezone, r.row.country) + (r.row.schedule_mode === "manual" ? ' <small class="warn">غير مؤكد</small>' : "")
          : r.state === "add" || r.state === "update" ? `<small class="mute">${esc(NOTE_REASON_AR[r.row.schedule_note] || "—")}</small>` : "";
        return `<div class="pv"><span class="mute">${r.line}</span><span class="st ${r.state}">${esc(st)}${notes ? `<small>${esc(notes)}</small>` : ""}</span>` +
          `<span dir="auto">${esc(r.row.company || "—")}${score}${prio} ${gradeBadge(r.row.email_grade)}</span><span class="em">${esc(r.row.email || "—")}</span><span>${when}</span></div>`;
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
      $("#importResult").innerHTML = `<h3>نتيجة الاستيراد · ${esc(state.pending.name)}</h3><div class="counts">${countsHtml(res.summary)}</div>
        <p class="mute small">لم تُرسل أي رسالة. راجع الفرص الجديدة واعتمدها من <a class="link" href="#list" id="goReady">جاهزة للاعتماد</a>.</p>`;
      $("#importResult").hidden = false;
      state.pending = null; $("#preview").hidden = true; $("#file").value = ""; $("#pasteBox").value = "";
      loadBatches(); loadFacets(); refreshStats();
      $("#importResult").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) { toast(err.message, true); btn.disabled = false; }
  });
  $("#importResult").addEventListener("click", (e) => { if (e.target.id === "goReady") { e.preventDefault(); setStage("ready"); } });

  async function readFile(file) {
    if (!file) return;
    if (/\.xlsx?$/i.test(file.name)) return toast("احفظ ملف Excel بصيغة CSV ثم ارفعه.", true);
    previewFile(file.name, await file.text());
  }
  const drop = $("#drop");
  $("#file").addEventListener("change", (e) => readFile(e.target.files[0]));
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("#file").click(); } });
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => readFile(e.dataTransfer.files[0]));
  $("#pasteBtn").addEventListener("click", () => {
    const t = $("#pasteBox").value;
    if (t.trim()) previewFile(`لصق ${new Date().toLocaleDateString("en-CA")}`, t);
  });

  /* ---------------- Reports */
  async function loadBatches() {
    const { batches } = await api("/api/batches");
    const sel = $("#fBatch"), cur = sel.value;
    sel.innerHTML = `<option value="">كل التقارير</option>` + batches.map((b) =>
      `<option value="${b.id}">${esc(b.report_date || fmtDate(b.created_at))} · ${esc(b.filename || "ملف")}</option>`).join("");
    sel.value = cur;
    $("#batchRows").style.setProperty("--cols", 8);
    $("#batchRows").innerHTML = `<div class="srow head"><span>وقت الرفع</span><span>التقرير</span><span>جديدة</span><span>محدّثة</span><span>مكررة</span><span>مستبعدة</span><span>ناقصة</span><span>أُرسل منها</span></div>` +
      (batches.length ? batches.map((b) => `<div class="srow click" data-batch="${b.id}"><span>${esc(fmtDate(b.created_at))}</span><span dir="auto">${esc(b.report_id || b.filename || "—")}${b.report_date ? ` <small class="mute">${esc(b.report_date)}</small>` : ""}${b.source === "api" ? ' <small class="mute">(آلي)</small>' : ""}</span><span>${b.rows_added}</span><span>${b.rows_updated || 0}</span><span>${b.rows_duplicate || 0}</span><span>${b.rows_excluded || 0}</span><span>${b.rows_invalid || 0}</span><span>${b.sent}</span></div>`).join("")
        : `<div class="srow"><span class="mute">لم يُرفع أي ملف بعد.</span></div>`);
  }
  $("#batchRows").addEventListener("click", async (e) => {
    const row = e.target.closest("[data-batch]"); if (!row) return;
    $$("#batchRows .srow").forEach((x) => x.classList.toggle("on", x === row));
    const d = await api(`/api/batches/${row.dataset.batch}`);
    const b = d.batch;
    const box = $("#batchDetail");
    box.innerHTML = `<div class="bd-head"><h3 dir="auto">${esc(b.report_id || b.filename || "ملف")}</h3><span class="mute">${esc(b.filename || "")} · ${esc(fmtDate(b.created_at))}${b.report_date ? " · تقرير " + esc(b.report_date) : ""}</span>
      <button class="btn ghost sm" data-filter-batch="${b.id}" type="button">عرض فرصه في القائمة</button></div>
      <div class="bd-grid"><div><h4 class="d-h">الفرص (${d.opportunities.length})</h4><ul class="bd-list">${d.opportunities.map((o) => `<li><b dir="auto">${esc(o.company || o.opportunity_id)}</b> <span class="score">${esc(o.score ?? "—")}</span> ${gradeBadge(o.email_grade)} <span class="mute small">${esc(STAGE_AR[o.stage] || "")}</span><div class="small mute" dir="auto">${esc(o.signal || "")}</div></li>`).join("") || '<li class="mute">لا يوجد</li>'}</ul></div>
      <div><h4 class="d-h">المصادر (${d.sources.length})</h4><ul class="bd-list">${d.sources.map((s) => `<li>${link(s.url)}<div class="small mute">${esc(s.company || "")}${s.published_on ? " · " + esc(s.published_on) : ""}${s.evidence_ar ? " · " + esc(s.evidence_ar) : ""}</div></li>`).join("") || '<li class="mute">لم تُحفظ مصادر لهذا الملف.</li>'}</ul></div></div>`;
    box.hidden = false;
    box.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $("#batchDetail").addEventListener("click", (e) => {
    const b = e.target.closest("[data-filter-batch]"); if (!b) return;
    state.filters.batch = b.dataset.filterBatch; $("#fBatch").value = b.dataset.filterBatch;
    setStage("all");
  });

  /* ---------------- Suppression */
  const KIND_AR = { email: "إيميل", domain: "نطاق كامل", company: "اسم شركة" };
  const REASON_AR = { unsubscribed: "ألغى عبر الرابط", unsubscribe: "طلب إيقاف", manual: "يدوي", bounced: "ارتداد", not_interested: "غير مهتم", competitor: "منافس أو شريك حالي" };
  async function loadSuppression() {
    const { suppression } = await api("/api/suppression");
    $("#suppRows").style.setProperty("--cols", 6);
    $("#suppRows").innerHTML = `<div class="srow head"><span>المحظور</span><span>النوع</span><span>الشركة</span><span>السبب</span><span>التاريخ</span><span></span></div>` +
      (suppression.length ? suppression.map((s) => `<div class="srow"><span dir="ltr" style="text-align:right">${esc(s.kind === "company" ? s.company || s.value : s.value)}</span><span>${esc(KIND_AR[s.kind] || s.kind)}</span><span dir="auto">${esc(s.company || "—")}</span><span>${esc(REASON_AR[s.reason] || s.reason)}${s.note ? `<small class="mute" dir="auto">${esc(s.note)}</small>` : ""}</span><span>${esc(fmtDate(s.created_at))}</span><span><button class="btn ghost sm" data-unsupp="${esc(s.value)}" type="button">إزالة</button></span></div>`).join("")
        : `<div class="srow"><span class="mute">القائمة فارغة.</span></div>`);
  }
  $("#suppForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const r = await api("/api/suppression", { method: "POST", body: { value: $("#suppValue").value, kind: $("#suppKind").value || undefined, reason: $("#suppReason").value, note: $("#suppNote").value } });
      $("#suppValue").value = ""; $("#suppNote").value = "";
      loadSuppression(); refreshStats();
      toast(`أُضيف (${KIND_AR[r.kind]})${r.affected ? ` · انتقلت ${nf.format(r.affected)} فرصة إلى ممنوع التواصل` : ""}`);
    } catch (err) { toast(err.message, true); }
  });
  $("#suppRows").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-unsupp]"); if (!b) return;
    const ok = await confirmBox("إزالة من قائمة المنع؟", "لن تُفحص هذه القيمة بعد الآن. الفرص الموجودة تبقى في ممنوع التواصل حتى تغيّرها بنفسك.", "إزالة");
    if (!ok) return;
    await api("/api/suppression/" + encodeURIComponent(b.dataset.unsupp), { method: "DELETE" });
    loadSuppression(); refreshStats();
  });

  boot().catch((err) => toast(err.message, true));
})();
