export interface Holiday {
  /** i18n key suffix: holiday.<id> */
  id: string;
  /** Day off work and school in Israel. */
  off: boolean;
  /** The evening before a holiday. */
  eve?: boolean;
}

type HebMonth = "tishri" | "heshvan" | "kislev" | "tevet" | "shevat" | "adar1" | "adar2" | "adar" | "nisan" | "iyar" | "sivan" | "tamuz" | "av" | "elul";

const hebrew = new Intl.DateTimeFormat("en-u-ca-hebrew", { year: "numeric", month: "long", day: "numeric" });

function hebrewDate(d: Date): { month: HebMonth; day: number } {
  const p = Object.fromEntries(hebrew.formatToParts(d).map((x) => [x.type, x.value]));
  const name = String(p.month).toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
  let month: HebMonth;
  if (name.startsWith("tish")) month = "tishri";
  else if (/^(hesh|chesh)/.test(name)) month = "heshvan";
  else if (name.startsWith("kis")) month = "kislev";
  else if (name.startsWith("tev")) month = "tevet";
  else if (/^(shev|shvat|sheb)/.test(name)) month = "shevat";
  else if (name.startsWith("adar")) month = /\b(ii|2|b)\b/.test(name) ? "adar2" : /\b(i|1|a)\b/.test(name) ? "adar1" : "adar";
  else if (name.startsWith("nis")) month = "nisan";
  else if (name.startsWith("iy")) month = "iyar";
  else if (name.startsWith("siv")) month = "sivan";
  else if (name.startsWith("tam")) month = "tamuz";
  else if (name === "av") month = "av";
  else month = "elul";
  return { month, day: Number(p.day) };
}

interface Rule {
  month: HebMonth | HebMonth[];
  day: number;
  /** Consecutive days from the start day. */
  days?: number;
  holiday: Holiday;
}

const RULES: Rule[] = [
  { month: "elul", day: 29, holiday: { id: "rhEve", off: false, eve: true } },
  { month: "tishri", day: 1, days: 2, holiday: { id: "rh", off: true } },
  { month: "tishri", day: 9, holiday: { id: "ykEve", off: false, eve: true } },
  { month: "tishri", day: 10, holiday: { id: "yk", off: true } },
  { month: "tishri", day: 14, holiday: { id: "sukkotEve", off: false, eve: true } },
  { month: "tishri", day: 15, holiday: { id: "sukkot", off: true } },
  { month: "tishri", day: 16, days: 5, holiday: { id: "sukkotMid", off: false } },
  { month: "tishri", day: 21, holiday: { id: "hoshana", off: false } },
  { month: "tishri", day: 22, holiday: { id: "simchat", off: true } },
  { month: "kislev", day: 25, days: 8, holiday: { id: "hanukkah", off: false } },
  { month: "shevat", day: 15, holiday: { id: "tuBishvat", off: false } },
  { month: ["adar2", "adar"], day: 14, holiday: { id: "purim", off: false } },
  { month: ["adar2", "adar"], day: 15, holiday: { id: "shushan", off: false } },
  { month: "nisan", day: 14, holiday: { id: "pesachEve", off: false, eve: true } },
  { month: "nisan", day: 15, holiday: { id: "pesach", off: true } },
  { month: "nisan", day: 16, days: 5, holiday: { id: "pesachMid", off: false } },
  { month: "nisan", day: 21, holiday: { id: "pesach7", off: true } },
  { month: "iyar", day: 18, holiday: { id: "lagBaomer", off: false } },
  { month: "iyar", day: 28, holiday: { id: "yerushalayim", off: false } },
  { month: "sivan", day: 5, holiday: { id: "shavuotEve", off: false, eve: true } },
  { month: "sivan", day: 6, holiday: { id: "shavuot", off: true } },
];

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
const keyOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Memorial days move around Shabbat: Shoah 27 Nisan, Zikaron 4 Iyar, Independence Day 5 Iyar. */
function movable(start: Date, hd: { month: HebMonth; day: number }, out: Map<string, Holiday[]>) {
  const put = (d: Date, h: Holiday) => out.set(keyOf(d), [...(out.get(keyOf(d)) ?? []), h]);
  const dow = start.getDay();
  if (hd.month === "nisan" && hd.day === 27) put(dow === 5 ? addDays(start, -1) : dow === 0 ? addDays(start, 1) : start, { id: "shoah", off: false });
  if (hd.month === "iyar" && hd.day === 5) {
    const independence = dow === 5 ? addDays(start, -1) : dow === 6 ? addDays(start, -2) : dow === 1 ? addDays(start, 1) : start;
    put(independence, { id: "independence", off: true });
    put(addDays(independence, -1), { id: "zikaron", off: false });
  }
}

/** Israeli holidays between two dates (inclusive), by day. */
export function holidaysBetween(from: Date, to: Date): Map<string, Holiday[]> {
  const out = new Map<string, Holiday[]>();
  const put = (d: Date, h: Holiday) => {
    if (d < from || d > to) return;
    out.set(keyOf(d), [...(out.get(keyOf(d)) ?? []), h]);
  };
  // Start a few days early so multi-day holidays that began before `from` still show.
  for (let d = addDays(from, -10); d <= addDays(to, 3); d = addDays(d, 1)) {
    const hd = hebrewDate(d);
    RULES.forEach((r) => {
      const months = Array.isArray(r.month) ? r.month : [r.month];
      if (hd.day !== r.day || !months.includes(hd.month)) return;
      for (let i = 0; i < (r.days ?? 1); i++) put(addDays(d, i), r.holiday);
    });
    const moved = new Map<string, Holiday[]>();
    movable(d, hd, moved);
    moved.forEach((list, k) => {
      const [y, m, day] = k.split("-").map(Number);
      list.forEach((h) => put(new Date(y, m, day, 12), h));
    });
  }
  return out;
}
