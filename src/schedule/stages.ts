import type { ScheduleGame } from "./schedule";
import { EUROPE_COMPETITION_ID } from "../prediction/types";

export type StageKey = "eighth" | "qf" | "sf" | "final";

export interface PlayoffStage {
  key: StageKey;
  /** First and last possible game day (best-of-three, so up to three games). */
  start: Date;
  end: Date;
}

/** BKT EuroCup 2026-27 playoff windows, from the official season announcement. */
const STAGES: PlayoffStage[] = [
  { key: "eighth", start: new Date(2027, 1, 2), end: new Date(2027, 1, 12) },
  { key: "qf", start: new Date(2027, 2, 9), end: new Date(2027, 2, 19) },
  { key: "sf", start: new Date(2027, 2, 31), end: new Date(2027, 3, 9) },
  { key: "final", start: new Date(2027, 3, 21), end: new Date(2027, 3, 30) },
];

const parse = (ddmmyyyy: string) => {
  const [d, m, y] = ddmmyyyy.split("/").map(Number);
  return new Date(y, m - 1, d);
};

/** Windows still ahead; once a real EuroCup game is scheduled inside one, the game replaces the placeholder. */
export function upcomingStages(games: ScheduleGame[], now: Date = new Date()): PlayoffStage[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const euro = games.filter((g) => g.competitionId === EUROPE_COMPETITION_ID).map((g) => parse(g.date));
  return STAGES.filter((s) => s.end >= today && !euro.some((d) => d >= s.start && d <= s.end));
}
