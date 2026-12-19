import { getLang } from "../i18n/i18n";

/** Hebrew names for the 32 EuroCup 2026-27 clubs, by EuroLeague club code (English comes from the API). */
const HEBREW: Record<string, string> = {
  JER: "הפועל ירושלים",
  ARI: "אריס סלוניקי",
  LEM: "לה מאן",
  LJU: "אולימפיה לובליאנה",
  TRT: "דרתונה",
  RTK: "רוסטוק",
  RIG: "ריגה זלי",
  BGS: "בורגוס",
  BAH: "בהצ'שהיר איסטנבול",
  PAO: "פאוק סלוניקי",
  ULM: "אולם",
  MAN: "מנרסה",
  LKB: "ליטקבליס",
  BCR: "רומא",
  BOS: "בוסנה סרייבו",
  BLK: "בלקן בוטבגרד",
  NAP: "נאפולי",
  BUR: "טופאש בורסה",
  BUD: "בודוצ'נוסט",
  NIN: "ניינרס כמניץ",
  BOU: "בורג-אן-ברס",
  TRN: "טרנטו",
  KLA: "נפטונאס קליפדה",
  WRO: "שלאסק ורוצלב",
  TNF: "טנריפה",
  VNC: "ונציה",
  LLI: "לונדון ליונס",
  MRO: "מקסימה רומא",
  FRA: "פרנקפורט",
  CLU: "קלוז'",
  TTK: "טורק טלקום אנקרה",
  SIA: "שאולאי",
};

export function euroTeamName(code: string, englishName: string): string {
  return getLang() === "en" ? englishName : (HEBREW[code] ?? englishName);
}
