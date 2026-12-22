// Contact-channel quality (A/B/C/Watch) and expansion track (global/regional/saudi) for an opportunity.

// A: founder or decision maker. B: expansion / partnerships lead. C: a team inbox (partnerships, BD, sales, hello).
// watch: no email yet, or the radar marked it to watch only.
const DECISION = /\b(founder|co-?founder|ceo|chief executive|owner|managing director|president|chairman|general manager|\bgm\b|managing partner|cto|coo|cfo|cmo|cro|cpo|chief)\b|مؤسس|الرئيس التنفيذي|المدير التنفيذي|المدير العام|مالك|شريك مؤسس/i;
const EXPANSION = /(expansion|partnership|alliances|business development|\bbd\b|international|global|growth|country manager|regional|mena|middle east|gcc|head of sales|vp sales|sales director|strategy|توسع|شراكات|تطوير الأعمال|المبيعات|النمو)/i;
const TEAM_INBOX = /^(partners?|partnerships?|alliances?|bd|bizdev|business|businessdev|sales|hello|hallo|hola|bonjour|hej|hi|info|contact|kontakt|contacto|team|office|mail|inquiry|enquiry|welcome|enquiries|inquiries|growth|expansion|international|mena|gcc|ksa|saudi|support|press|media|marketing)([._-].*)?$/i;

export const GRADES = ["A", "B", "C", "watch"];
export const TRACKS = ["global", "regional", "saudi"];

export function gradeOf({ email, role, priority, explicit }) {
  const ex = String(explicit || "").trim();
  if (/^[abc]$/i.test(ex)) return ex.toUpperCase();
  if (/^watch|مراقبة/i.test(ex)) return "watch";
  if (!email || String(priority || "").toLowerCase() === "watch") return "watch";
  const local = String(email).split("@")[0];
  if (TEAM_INBOX.test(local)) return "C";
  if (DECISION.test(role || "")) return "A";
  if (EXPANSION.test(role || "")) return "B";
  return role ? "B" : "C";
}

const REGIONAL = new Set(["AE", "KW", "QA", "BH", "OM", "JO", "EG", "LB", "IQ", "MA", "TN", "DZ", "LY", "SD", "YE", "PS", "SY", "TR"]);
export function trackOf({ country, explicit }) {
  const ex = String(explicit || "").trim().toLowerCase();
  if (/global|international|عالمي|دولي/.test(ex)) return "global";
  if (/regional|gcc|mena|إقليمي|اقليمي|خليجي/.test(ex)) return "regional";
  if (/saudi|ksa|local|سعودي|محلي/.test(ex)) return "saudi";
  const cc = String(country || "").trim().toUpperCase();
  if (!cc) return null;
  if (cc === "SA") return "saudi";
  if (REGIONAL.has(cc)) return "regional";
  return "global";
}
