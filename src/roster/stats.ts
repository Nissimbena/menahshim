import type { PlayerGameLine } from "../api/backend";

export type Kind = "all" | "league" | "euro";
export const KINDS: Kind[] = ["all", "league", "euro"];

export function inKind(line: PlayerGameLine, kind: Kind): boolean {
  return kind === "all" || line.kind === kind;
}

/** Per-game averages over the games the player actually played (minutes > 0). */
export interface Avg {
  games: number;
  started: number;
  min: number;
  pts: number;
  reb: number;
  oreb: number;
  dreb: number;
  ast: number;
  stl: number;
  blk: number;
  tov: number;
  pf: number;
  eff: number;
  plusMinus: number | null;
  fgm: number;
  fga: number;
  fg3m: number;
  fg3a: number;
  ftm: number;
  fta: number;
  fgPct: number | null;
  fg3Pct: number | null;
  ftPct: number | null;
  /** Season totals, shown as made/attempted next to the percentages. */
  fgmTotal: number;
  fgaTotal: number;
  fg3mTotal: number;
  fg3aTotal: number;
  ftmTotal: number;
  ftaTotal: number;
  bestPts: number;
  totalPts: number;
}

export function averages(lines: PlayerGameLine[]): Avg | null {
  const played = lines.filter((l) => l.seconds > 0);
  if (!played.length) return null;
  const n = played.length;
  const sum = (f: (l: PlayerGameLine) => number) => played.reduce((s, l) => s + f(l), 0);
  const mean = (f: (l: PlayerGameLine) => number) => sum(f) / n;
  const pct = (made: number, att: number) => (att ? (made / att) * 100 : null);
  const pm = played.filter((l) => l.plusMinus != null);
  const fgm = sum((l) => l.fg2m + l.fg3m);
  const fga = sum((l) => l.fg2a + l.fg3a);
  return {
    games: n,
    started: played.filter((l) => l.starter).length,
    min: mean((l) => l.seconds) / 60,
    pts: mean((l) => l.pts),
    reb: mean((l) => l.reb),
    oreb: mean((l) => l.oreb),
    dreb: mean((l) => l.dreb),
    ast: mean((l) => l.ast),
    stl: mean((l) => l.stl),
    blk: mean((l) => l.blk),
    tov: mean((l) => l.tov),
    pf: mean((l) => l.pf),
    eff: mean((l) => l.eff),
    plusMinus: pm.length ? pm.reduce((s, l) => s + (l.plusMinus ?? 0), 0) / pm.length : null,
    fgm: fgm / n,
    fga: fga / n,
    fg3m: sum((l) => l.fg3m) / n,
    fg3a: sum((l) => l.fg3a) / n,
    ftm: sum((l) => l.ftm) / n,
    fta: sum((l) => l.fta) / n,
    fgPct: pct(fgm, fga),
    fg3Pct: pct(sum((l) => l.fg3m), sum((l) => l.fg3a)),
    ftPct: pct(sum((l) => l.ftm), sum((l) => l.fta)),
    fgmTotal: fgm,
    fgaTotal: fga,
    fg3mTotal: sum((l) => l.fg3m),
    fg3aTotal: sum((l) => l.fg3a),
    ftmTotal: sum((l) => l.ftm),
    ftaTotal: sum((l) => l.fta),
    bestPts: Math.max(...played.map((l) => l.pts)),
    totalPts: sum((l) => l.pts),
  };
}

export interface MetricDef {
  key: keyof Avg;
  labelKey: string;
  digits: number;
  percent?: boolean;
  lowerIsBetter?: boolean;
}

/** The comparable numbers, in display order. */
export const METRICS: MetricDef[] = [
  { key: "pts", labelKey: "roster.m.pts", digits: 1 },
  { key: "reb", labelKey: "roster.m.reb", digits: 1 },
  { key: "ast", labelKey: "roster.m.ast", digits: 1 },
  { key: "stl", labelKey: "roster.m.stl", digits: 1 },
  { key: "blk", labelKey: "roster.m.blk", digits: 1 },
  { key: "tov", labelKey: "roster.m.tov", digits: 1, lowerIsBetter: true },
  { key: "fgPct", labelKey: "roster.m.fg", digits: 0, percent: true },
  { key: "fg3Pct", labelKey: "roster.m.three", digits: 0, percent: true },
  { key: "ftPct", labelKey: "roster.m.ft", digits: 0, percent: true },
  { key: "min", labelKey: "roster.m.min", digits: 1 },
  { key: "eff", labelKey: "roster.m.eff", digits: 1 },
  { key: "plusMinus", labelKey: "roster.m.pm", digits: 1 },
];

export function fmt(value: number | null | undefined, digits = 1, percent = false): string {
  if (value == null || Number.isNaN(value)) return "–";
  return `${value.toFixed(digits)}${percent ? "%" : ""}`;
}

export function fmtSeconds(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

export function ageOf(birthDate: string | null): number | null {
  if (!birthDate) return null;
  const [d, m, y] = birthDate.split("/").map(Number);
  if (!d || !m || !y) return null;
  const now = new Date();
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age -= 1;
  return age;
}

let cache: Promise<PlayerGameLine[]> | null = null;
/** One fetch for the whole session: every stored game line of our players. */
export function loadPlayerGames(fetcher: () => Promise<PlayerGameLine[]>): Promise<PlayerGameLine[]> {
  if (!cache) {
    cache = fetcher().catch((err) => {
      cache = null;
      throw err;
    });
  }
  return cache;
}
