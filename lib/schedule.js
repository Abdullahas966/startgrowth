// Send-time rules: the recipient's working days, public holidays and two local send windows.
// Times are kept in UTC (ISO text); the recipient's local time is worked out from an IANA time zone.
import Holidays from "date-holidays";

export const RIYADH = "Asia/Riyadh";
// Two local windows, so morning and afternoon sends can be compared.
export const WINDOWS = {
  morning: { from: 9 * 60 + 15, to: 10 * 60 + 15 },
  afternoon: { from: 13 * 60 + 30, to: 14 * 60 + 30 },
};
const SLOT_STEP = 10; // minutes between two sends in the same window
const MIN_GAP_MS = 4 * 60e3; // no two scheduled sends closer than this

// Weekend days (0 = Sunday ... 6 = Saturday).
const FRI_SAT = new Set(["SA", "KW", "QA", "BH", "OM", "JO", "EG", "IQ", "DZ", "SY", "LY", "SD", "YE", "IL"]);
export function weekendOf(cc) {
  if (FRI_SAT.has(cc)) return [5, 6];
  if (cc === "IR") return [5];
  if (cc === "AF") return [4, 5];
  return [6, 0];
}

const holidayCache = new Map();
function holidaysFor(cc) {
  if (!holidayCache.has(cc)) {
    let h = null;
    try { h = cc ? new Holidays(cc) : null; if (h && !h.getTimezones().length) h = null; } catch { h = null; }
    holidayCache.set(cc, h);
  }
  return holidayCache.get(cc);
}

// Country code -> time zone. certain is false when the country spans several zones (US, Canada, Australia...).
export function zoneForCountry(cc) {
  const h = holidaysFor(String(cc || "").toUpperCase());
  const zones = h ? h.getTimezones().filter(isZone) : [];
  return zones.length ? { tz: zones[0], certain: zones.length === 1 } : { tz: null, certain: false };
}

export function isZone(tz) {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return !!tz; } catch { return false; }
}

const partsFmt = new Map();
// Local calendar parts of an instant in a time zone.
export function localParts(date, tz) {
  if (!partsFmt.has(tz)) {
    partsFmt.set(tz, new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short",
    }));
  }
  const o = {};
  for (const p of partsFmt.get(tz).formatToParts(date)) o[p.type] = p.value;
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(o.weekday);
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, wd };
}

// A wall-clock time in a time zone -> the UTC instant.
export function zonedToUtc(y, m, d, h, mi, tz) {
  const want = Date.UTC(y, m - 1, d, h, mi);
  let t = want;
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(t), tz);
    const diff = want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
    if (!diff) break;
    t += diff;
  }
  return new Date(t);
}

export const iso = (d) => new Date(d).toISOString().replace(/\.\d{3}Z$/, "Z");
const pad = (n) => String(n).padStart(2, "0");
export const localIso = (p) => `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;

export function windowOfMinutes(min) {
  for (const [k, w] of Object.entries(WINDOWS)) if (min >= w.from && min <= w.to) return k;
  return null;
}

// Public holiday name on a local date, or null.
export function holidayOn(cc, y, m, d) {
  const h = holidaysFor(String(cc || "").toUpperCase());
  if (!h) return null;
  // Noon local time sits inside the holiday's day in any of the country's zones.
  const list = h.isHoliday(new Date(`${y}-${pad(m)}-${pad(d)}T12:00:00`)) || [];
  const hit = list.find((x) => x.type === "public" || x.type === "bank");
  return hit ? hit.name : null;
}

// Checks one UTC instant against the rules for this recipient. Returns the problems found (empty = fine).
export function checkSlot(utc, { tz, cc }) {
  const problems = [];
  const p = localParts(new Date(utc), tz);
  if (weekendOf(cc).includes(p.wd)) problems.push("weekend");
  const hol = cc ? holidayOn(cc, p.y, p.m, p.d) : null;
  if (hol) problems.push("holiday:" + hol);
  if (!windowOfMinutes(p.h * 60 + p.mi)) problems.push("outside_window");
  if (new Date(utc).getTime() < Date.now()) problems.push("past");
  return { problems, local: p, window: windowOfMinutes(p.h * 60 + p.mi) };
}

// The Riyadh calendar day of an instant, used for the daily limit.
export function riyadhDay(utc) {
  const p = localParts(new Date(utc), RIYADH);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

// The next free slot that follows the rules.
//  after: earliest instant; prefer: window to try first ("morning"/"afternoon") or a function(dayKey) -> order;
//  taken: UTC ms of sends already scheduled; dayCount(dayKey) -> sends planned that Riyadh day; limit: daily limit.
export function nextSlot({ tz, cc, after = Date.now(), prefer = null, only = null, taken = [], dayCount = () => 0, limit = Infinity, jitter = 0 }) {
  if (!tz) return null;
  const start = localParts(new Date(Math.max(after, Date.now() + 2 * 60e3)), tz);
  const base = Date.UTC(start.y, start.m - 1, start.d);
  for (let i = 0; i < 60; i++) {
    const dd = new Date(base + i * 864e5);
    const y = dd.getUTCFullYear(), m = dd.getUTCMonth() + 1, d = dd.getUTCDate();
    if (weekendOf(cc).includes(dd.getUTCDay())) continue;
    if (cc && holidayOn(cc, y, m, d)) continue;
    const order = only ? [only] : prefer === "afternoon" ? ["afternoon", "morning"] : ["morning", "afternoon"];
    for (const w of order) {
      const win = WINDOWS[w];
      for (let min = win.from + (jitter % SLOT_STEP); min <= win.to - 5; min += SLOT_STEP) {
        const utc = zonedToUtc(y, m, d, Math.floor(min / 60), min % 60, tz);
        const t = utc.getTime();
        if (t < Math.max(after, Date.now() + 2 * 60e3)) continue;
        if (taken.some((x) => Math.abs(x - t) < MIN_GAP_MS)) continue;
        if (dayCount(riyadhDay(utc)) >= limit) break;
        return { utc: iso(utc), window: w };
      }
    }
  }
  return null;
}

// End of the window that contains this instant (UTC ms), or null when it is outside both windows.
export function windowEnd(utc, tz) {
  const p = localParts(new Date(utc), tz);
  const w = windowOfMinutes(p.h * 60 + p.mi);
  if (!w) return null;
  const end = WINDOWS[w].to;
  return zonedToUtc(p.y, p.m, p.d, Math.floor(end / 60), end % 60, tz).getTime();
}

/* ------------------------------------------- Suggested time from next_action_ar */

const AR_MONTHS = {
  "يناير": 1, "كانون الثاني": 1, "فبراير": 2, "شباط": 2, "مارس": 3, "آذار": 3, "اذار": 3, "أبريل": 4, "ابريل": 4, "إبريل": 4, "نيسان": 4,
  "مايو": 5, "أيار": 5, "ايار": 5, "يونيو": 6, "يونيه": 6, "حزيران": 6, "يوليو": 7, "يوليه": 7, "تموز": 7, "أغسطس": 8, "اغسطس": 8, "آب": 8,
  "سبتمبر": 9, "أيلول": 9, "ايلول": 9, "أكتوبر": 10, "اكتوبر": 10, "تشرين الأول": 10, "نوفمبر": 11, "تشرين الثاني": 11, "ديسمبر": 12, "كانون الأول": 12,
};
const EN_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const AR_CITIES = {
  "تالين": "Europe/Tallinn", "لندن": "Europe/London", "برلين": "Europe/Berlin", "باريس": "Europe/Paris", "أمستردام": "Europe/Amsterdam", "امستردام": "Europe/Amsterdam",
  "ستوكهولم": "Europe/Stockholm", "هلسنكي": "Europe/Helsinki", "كوبنهاغن": "Europe/Copenhagen", "أوسلو": "Europe/Oslo", "مدريد": "Europe/Madrid", "روما": "Europe/Rome",
  "ميلانو": "Europe/Rome", "زيورخ": "Europe/Zurich", "فيينا": "Europe/Vienna", "وارسو": "Europe/Warsaw", "دبلن": "Europe/Dublin", "لشبونة": "Europe/Lisbon", "إسطنبول": "Europe/Istanbul",
  "اسطنبول": "Europe/Istanbul", "دبي": "Asia/Dubai", "أبوظبي": "Asia/Dubai", "ابوظبي": "Asia/Dubai", "القاهرة": "Africa/Cairo", "عمّان": "Asia/Amman", "عمان": "Asia/Amman",
  "الدوحة": "Asia/Qatar", "الكويت": "Asia/Kuwait", "المنامة": "Asia/Bahrain", "مسقط": "Asia/Muscat", "سنغافورة": "Asia/Singapore", "هونغ كونغ": "Asia/Hong_Kong",
  "طوكيو": "Asia/Tokyo", "سيول": "Asia/Seoul", "بنغالور": "Asia/Kolkata", "مومباي": "Asia/Kolkata", "نيويورك": "America/New_York", "بوسطن": "America/New_York",
  "سان فرانسيسكو": "America/Los_Angeles", "لوس أنجلوس": "America/Los_Angeles", "سياتل": "America/Los_Angeles", "شيكاغو": "America/Chicago", "أوستن": "America/Chicago",
  "تورونتو": "America/Toronto", "فانكوفر": "America/Vancouver", "سيدني": "Australia/Sydney", "ملبورن": "Australia/Melbourne",
};
const EN_ALIASES = { "san francisco": "America/Los_Angeles", "silicon valley": "America/Los_Angeles", "seattle": "America/Los_Angeles", "austin": "America/Chicago", "boston": "America/New_York", "bangalore": "Asia/Kolkata", "bengaluru": "Asia/Kolkata", "mumbai": "Asia/Kolkata", "abu dhabi": "Asia/Dubai", "milan": "Europe/Rome", "munich": "Europe/Berlin" };
let cityIndex = null;
function cityZones() {
  if (!cityIndex) {
    cityIndex = { ...EN_ALIASES };
    for (const tz of Intl.supportedValuesOf("timeZone")) {
      const city = tz.split("/").pop().replace(/_/g, " ").toLowerCase();
      if (city.length > 3 && !(city in cityIndex)) cityIndex[city] = tz;
    }
  }
  return cityIndex;
}
const RIYADH_MARK = /(الرياض|riyadh|🇸🇦|ksa\b|بتوقيت السعودية|توقيت مكة|مكة المكرمة|saudi time|\bast\b)/i;
const MORNING = /(صباح|morning|\bam window|نافذة الصباح)/i;
const AFTERNOON = /(بعد الظهر|ظهر|عصر|afternoon|نافذة الظهيرة|مسائ)/i;
const UNCERTAIN = /(غير مؤكد|غير محدد|يحدد لاحق|لاحقاً|لاحقا|بعد التأكد|tbd|to be confirmed|not sure|unclear|تقريب)/i;

export const toLatinDigits = (s) => String(s || "")
  .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x660))
  .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x6f0))
  .replace(/[٫]/g, ":");

function findDate(t, refYear) {
  let m;
  if ((m = t.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/))) return { y: +m[1], m: +m[2], d: +m[3] };
  if ((m = t.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/))) return { y: +m[3], m: +m[2], d: +m[1] };
  for (const [name, mo] of Object.entries(AR_MONTHS)) {
    const re = new RegExp(`(\\d{1,2})\\s*(?:من\\s*)?${name}(?:\\s*،?\\s*(20\\d{2}))?`);
    if ((m = t.match(re))) return { y: m[2] ? +m[2] : refYear, m: mo, d: +m[1], noYear: !m[2] };
  }
  const en = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s*(20\d{2})?/i)
    || t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(20\d{2})?/i);
  if (en) {
    const monthFirst = isNaN(+en[1]);
    const mo = EN_MONTHS.indexOf((monthFirst ? en[1] : en[2]).toLowerCase().slice(0, 3)) + 1;
    const d = +(monthFirst ? en[2] : en[1]);
    return { y: en[3] ? +en[3] : refYear, m: mo, d, noYear: !en[3] };
  }
  return null;
}

function findTimes(t) {
  const re = /(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?|صباحاً|صباحًا|صباحا|مساءً|مساءا|مساء|ظهراً|ظهرًا|ظهرا|ص|م)?(?![\d])/gi;
  const hits = [];
  let m;
  while ((m = re.exec(t))) hits.push({ m, start: m.index, end: m.index + m[0].length });
  const out = [];
  hits.forEach(({ m, start, end }, i) => {
    let h = +m[1];
    const mi = +m[2];
    const suf = (m[3] || "").toLowerCase().replace(/\./g, "");
    if (/^(pm|م|مساء|مساءً|مساءا)$/.test(suf) && h < 12) h += 12;
    if (/^(ظهرا|ظهرًا|ظهراً)$/.test(suf) && h < 11) h += 12;
    if (/^(am|ص|صباحا|صباحًا|صباحاً)$/.test(suf) && h === 12) h = 0;
    if (h > 23 || mi > 59) return;
    // Look only between this time and its neighbours, and only up to the nearest separator.
    const prevEnd = i ? hits[i - 1].end : 0;
    const nextStart = i < hits.length - 1 ? hits[i + 1].start : t.length;
    const before = t.slice(Math.max(prevEnd, start - 28), start).split(/[/|،,؛;()\n—–]/).pop();
    const after = t.slice(end, Math.min(nextStart, end + 28)).split(/[/|،,؛;()\n—–]/)[0];
    out.push({ h, mi, riyadh: RIYADH_MARK.test(after) || RIYADH_MARK.test(before) });
  });
  return out;
}

function findZone(t) {
  for (const [ar, tz] of Object.entries(AR_CITIES)) if (t.includes(ar)) return tz;
  const lower = t.toLowerCase();
  const idx = cityZones();
  for (const [city, tz] of Object.entries(idx)) {
    if (city === "riyadh") continue;
    const i = lower.indexOf(city);
    if (i >= 0 && !/[a-z]/.test(lower[i - 1] || "") && !/[a-z]/.test(lower[i + city.length] || "")) return tz;
  }
  const m = t.match(/\b([A-Z][a-z]+\/[A-Z][A-Za-z_]+(?:\/[A-Za-z_]+)?)\b/);
  if (m && isZone(m[1])) return m[1];
  return null;
}

// Reads a suggested send time out of free text such as next_action_ar.
//   ok: { status: "ok", utc, tz, window, source }
//   otherwise { status: "none" | "uncertain", reason }
export function parseSuggestion(text, { cc, tz: knownTz, refDate } = {}) {
  const t = toLatinDigits(text).replace(/\s+/g, " ");
  if (!t.trim()) return { status: "none", reason: "empty" };
  const ref = refDate ? new Date(refDate) : new Date();
  const date = findDate(t, ref.getUTCFullYear());
  const times = findTimes(t);
  const windowHint = MORNING.test(t) ? "morning" : AFTERNOON.test(t) ? "afternoon" : null;
  if (!date && !times.length) return { status: "none", reason: "no_time", window: windowHint };
  if (UNCERTAIN.test(t)) return { status: "uncertain", reason: "uncertain_words", window: windowHint };
  if (!date) return { status: "uncertain", reason: "no_date", window: windowHint };
  if (date.noYear && Date.UTC(date.y, date.m - 1, date.d) < Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate()) - 864e5) date.y += 1;
  if (!(date.m >= 1 && date.m <= 12 && date.d >= 1 && date.d <= 31)) return { status: "uncertain", reason: "bad_date" };

  const named = findZone(t);
  const country = zoneForCountry(cc);
  const tz = isZone(knownTz) ? knownTz : named || (country.certain ? country.tz : null);
  const local = times.find((x) => !x.riyadh);
  const riyadh = times.find((x) => x.riyadh);
  let utc = null, source = null;
  if (local && tz) { utc = zonedToUtc(date.y, date.m, date.d, local.h, local.mi, tz); source = "local"; }
  else if (riyadh) { utc = zonedToUtc(date.y, date.m, date.d, riyadh.h, riyadh.mi, RIYADH); source = "riyadh"; }
  else if (!times.length) return { status: "uncertain", reason: "no_time", window: windowHint, tz };
  else return { status: "uncertain", reason: "no_timezone", window: windowHint };
  const zone = tz || named || country.tz;
  if (!zone) return { status: "uncertain", reason: "no_timezone", window: windowHint };
  const p = localParts(utc, zone);
  const tzCertain = !!(isZone(knownTz) || named || country.certain);
  return { status: "ok", utc: iso(utc), tz: zone, tzCertain, window: windowOfMinutes(p.h * 60 + p.mi) || windowHint, source };
}
