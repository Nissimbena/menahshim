/**
 * Monte Carlo engine for the EuroCup group stage (see the odds calculator).
 *
 * Per group: the remaining games are simulated N times with a simple rank-based win model, the user's locked
 * winners are applied first, and the final-rank matrix P(team, rank) is returned. On top of that the same loop plays
 * the playoff bracket (top 4 of each group, Eighthfinals -> Final) to answer "who do we meet on the way".
 */

import { rankGroup, type GameResult } from "./groupRanking";

export interface TeamState {
  id: string;
  /** 1..n, the position before the simulation. */
  currentRank: number;
  wins: number;
  losses: number;
  /** Accumulated point difference - the approximate tie-break. */
  pointDiff: number;
}

export interface Match {
  matchId: string;
  round: number;
  homeTeamId: string;
  awayTeamId: string;
  /** null = open for simulation; a team id = locked by the user. */
  lockedWinnerId: string | null;
}

export interface EngineConfig {
  iterations: number;
  baseProb: number;
  stepPerRankDiff: number;
  maxProbCap: number;
  tieBreakNoiseStd: number;
}

export interface ProbabilityResult {
  iterationsRun: number;
  executionTimeMs: number;
  /** teamId -> n probabilities (index 0 = 1st place). */
  probabilities: Record<string, number[]>;
}

export const DEFAULT_CONFIG: EngineConfig = {
  iterations: 50_000,
  baseProb: 0.5,
  stepPerRankDiff: 0.1,
  maxProbCap: 0.8,
  tieBreakNoiseStd: 0.001,
};

export const QUALIFIERS_PER_GROUP = 4;

/** Seeded PRNG: the same locks always give exactly the same percentages. */
export function mulberry32(seed: number): () => number {
  // State lives in a typed array: a closed-over uint32 number would be boxed (allocated) on every call.
  const state = new Uint32Array(1);
  state[0] = seed;
  return () => {
    state[0] += 0x6d2b79f5;
    let t = state[0];
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeGauss(rng: () => number): () => number {
  const spare = new Float64Array(1);
  const has = new Uint8Array(1);
  return () => {
    if (has[0]) {
      has[0] = 0;
      return spare[0];
    }
    let u = 0;
    while (u === 0) u = rng();
    const v = rng();
    const r = Math.sqrt(-2 * Math.log(u));
    spare[0] = r * Math.sin(2 * Math.PI * v);
    has[0] = 1;
    return r * Math.cos(2 * Math.PI * v);
  };
}

/** P(A wins) from the two ranks (1 = best). The higher-ranked side gets 50% up to one place apart, +10% per extra place, capped. */
export function matchWinProb(rankA: number, rankB: number, cfg: EngineConfig = DEFAULT_CONFIG): number {
  const d = Math.abs(rankA - rankB);
  const higher = d <= 1 ? 0.5 : Math.min(cfg.maxProbCap, cfg.baseProb + cfg.stepPerRankDiff * (d - 1));
  return rankA < rankB ? higher : 1 - higher;
}

export interface PreparedGroup {
  ids: string[];
  wins: number[];
  losses: number[];
  pointDiff: number[];
  /** Position 1..n after the locks were applied (wins, then point difference). */
  rank: number[];
  /** Team indexes ordered by that rank. */
  order: number[];
  open: { home: number; away: number; pHome: number }[];
}

/** Applies the user's locks (+1 win / +1 loss), re-ranks the table and keeps only the open games. */
export function prepareGroup(
  teams: TeamState[],
  matches: Match[],
  cfg: EngineConfig = DEFAULT_CONFIG,
  results: GameResult[] = [],
): PreparedGroup {
  const ids = teams.map((t) => t.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  const wins = teams.map((t) => t.wins);
  const losses = teams.map((t) => t.losses);
  const pointDiff = teams.map((t) => t.pointDiff);

  const openMatches: { home: number; away: number }[] = [];
  const picked: GameResult[] = [];
  for (const m of matches) {
    const h = index.get(m.homeTeamId);
    const a = index.get(m.awayTeamId);
    if (h === undefined || a === undefined) continue;
    if (m.lockedWinnerId === m.homeTeamId) {
      wins[h]++;
      losses[a]++;
      picked.push({ home: m.homeTeamId, away: m.awayTeamId, homeScore: 0, awayScore: 0, homeWon: true, unknownMargin: true });
    } else if (m.lockedWinnerId === m.awayTeamId) {
      wins[a]++;
      losses[h]++;
      picked.push({ home: m.homeTeamId, away: m.awayTeamId, homeScore: 0, awayScore: 0, homeWon: false, unknownMargin: true });
    } else {
      openMatches.push({ home: h, away: a });
    }
  }

  // Table order by the bylaws (head-to-head included) when the played results are known; otherwise wins, fewer games, official position.
  const order =
    results.length > 0
      ? rankGroup(ids, [...results, ...picked]).map((id) => index.get(id) as number)
      : ids
          .map((_, i) => i)
          .sort((x, y) => wins[y] - wins[x] || wins[x] + losses[x] - (wins[y] + losses[y]) || teams[x].currentRank - teams[y].currentRank);
  const rank = new Array<number>(ids.length);
  order.forEach((teamIdx, pos) => (rank[teamIdx] = pos + 1));

  const open = openMatches.map((m) => ({ ...m, pHome: matchWinProb(rank[m.home], rank[m.away], cfg) }));
  return { ids, wins, losses, pointDiff, rank, order, open };
}

// ---------------------------------------------------------------------------- tournament

/** Eighthfinal A..H as [position, group index, position, group index]; the first side has home-court advantage. */
const EIGHTHFINALS: number[][] = [
  [1, 0, 4, 1], // 1A - 4B
  [2, 2, 3, 3], // 2C - 3D
  [2, 3, 3, 2], // 2D - 3C
  [1, 1, 4, 0], // 1B - 4A
  [1, 3, 4, 2], // 1D - 4C
  [2, 0, 3, 1], // 2A - 3B
  [2, 1, 3, 0], // 2B - 3A
  [1, 2, 4, 3], // 1C - 4D
];

export interface GroupInput {
  letter: string;
  teams: TeamState[];
  matches: Match[];
  /** Results already played in the group (scores included), for the exact tie-breaks. */
  results?: GameResult[];
}

export interface OddsInput {
  /** In the order A, B, C, D. */
  groups: GroupInput[];
  /** The team whose road through the bracket is tracked. */
  ourId: string;
  turkishIds: string[];
}

export interface RoundOdds {
  /** Probability that we play this round. */
  reach: number;
  /** Probability that our opponent in this round is Turkish. */
  faceTurkish: number;
  faceTurkishByTeam: Record<string, number>;
  /** Probability that we win this round's series. */
  win: number;
}

export interface OddsResult {
  iterationsRun: number;
  executionTimeMs: number;
  groups: Record<string, ProbabilityResult>;
  /** Team ids per group in table order after the locks. */
  tables: Record<string, string[]>;
  ours: {
    qualify: number;
    /** We meet a Turkish team in at least one round up to the Final. */
    anyTurkish: number;
    champion: number;
    /** Eighthfinals, Quarterfinals, Semifinals, Final. */
    rounds: RoundOdds[];
  };
}

export interface RunOptions {
  /** Return true to abort (a newer run replaced this one). */
  cancelled?: () => boolean;
  chunk?: number;
  seed?: number;
}

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function runOdds(input: OddsInput, cfg: EngineConfig = DEFAULT_CONFIG, opts: RunOptions = {}): Promise<OddsResult | null> {
  const t0 = performance.now();
  const rng = mulberry32(opts.seed ?? 0x5eed);
  const gauss = makeGauss(rng);
  const N = cfg.iterations;
  const chunk = opts.chunk ?? 10_000;

  const prepared = input.groups.map((g) => prepareGroup(g.teams, g.matches, cfg, g.results));
  const G = prepared.length;
  const base: number[] = [];
  let total = 0;
  for (const p of prepared) {
    base.push(total);
    total += p.ids.length;
  }
  const globalIds = prepared.flatMap((p) => p.ids);
  const ourG = globalIds.indexOf(input.ourId);
  const isTr = new Uint8Array(total);
  for (const id of input.turkishIds) {
    const i = globalIds.indexOf(id);
    if (i >= 0) isTr[i] = 1;
  }

  // Win probability for a playoff series between seeds 1..16 (same rank model as the group games).
  const SEEDS = G * QUALIFIERS_PER_GROUP;
  const pSeed = new Float64Array((SEEDS + 1) * (SEEDS + 1));
  for (let a = 1; a <= SEEDS; a++) for (let b = 1; b <= SEEDS; b++) pSeed[a * (SEEDS + 1) + b] = matchWinProb(a, b, cfg);

  const rankCounts = prepared.map((p) => new Uint32Array(p.ids.length * p.ids.length));
  const simWins = prepared.map((p) => new Float64Array(p.ids.length));
  const score = prepared.map((p) => new Float64Array(p.ids.length));
  const order = prepared.map((p) => Int32Array.from(p.order));
  const openHome = prepared.map((p) => Int32Array.from(p.open.map((m) => m.home)));
  const openAway = prepared.map((p) => Int32Array.from(p.open.map((m) => m.away)));
  const openP = prepared.map((p) => Float64Array.from(p.open.map((m) => m.pHome)));
  const diff = prepared.map((p) => Float64Array.from(p.pointDiff));
  const baseWins = prepared.map((p) => Float64Array.from(p.wins));
  const quals = Array.from({ length: G }, () => new Int32Array(QUALIFIERS_PER_GROUP));
  const seed = new Int32Array(total);
  const qList = new Int32Array(SEEDS);
  const qKey = new Float64Array(SEEDS);
  const r8 = new Int32Array(8);
  const r4 = new Int32Array(4);
  const r2 = new Int32Array(2);

  const reach = [0, 0, 0, 0];
  const faceTr = [0, 0, 0, 0];
  const won = [0, 0, 0, 0];
  const faceTeam = [0, 1, 2, 3].map(() => new Uint32Array(total));
  let anyTr = 0;
  let metTr = false;

  const play = (a: number, b: number, round: number): number => {
    const w = rng() < pSeed[seed[a] * (SEEDS + 1) + seed[b]] ? a : b;
    if (a === ourG || b === ourG) {
      const opp = a === ourG ? b : a;
      reach[round]++;
      faceTeam[round][opp]++;
      if (isTr[opp]) {
        faceTr[round]++;
        metTr = true;
      }
      if (w === ourG) won[round]++;
    }
    return w;
  };

  // Plain (non-async) function so the engine can JIT the hot loop.
  const runIterations = (count: number) => {
    for (let iter = 0; iter < count; iter++) {
      let nq = 0;
      for (let g = 0; g < G; g++) {
        const n = prepared[g].ids.length;
        const w = simWins[g];
        const ord = order[g];
        const bw = baseWins[g];
        const open = openP[g];
        if (open.length > 0) {
          for (let i = 0; i < n; i++) w[i] = bw[i];
          const hs = openHome[g];
          const as = openAway[g];
          for (let k = 0; k < open.length; k++) {
            if (rng() < open[k]) w[hs[k]]++;
            else w[as[k]]++;
          }
          const sc = score[g];
          const df = diff[g];
          for (let i = 0; i < n; i++) {
            sc[i] = w[i] + df[i] * 1e-4 + cfg.tieBreakNoiseStd * gauss();
            ord[i] = i;
          }
          // insertion sort by score, highest first
          for (let i = 1; i < n; i++) {
            const t = ord[i];
            const s = sc[t];
            let j = i - 1;
            while (j >= 0 && sc[ord[j]] < s) {
              ord[j + 1] = ord[j];
              j--;
            }
            ord[j + 1] = t;
          }
        } else {
          for (let i = 0; i < n; i++) w[i] = bw[i]; // nothing left to play: the table is final
        }
        const counts = rankCounts[g];
        for (let pos = 0; pos < n; pos++) counts[ord[pos] * n + pos]++;
        for (let pos = 0; pos < QUALIFIERS_PER_GROUP; pos++) {
          const t = ord[pos];
          const gi = base[g] + t;
          quals[g][pos] = gi;
          // seeding key: group position, then wins, then point difference (smaller = better seed)
          qKey[nq] = (pos + 1) * 1e7 - w[t] * 1e4 - diff[g][t];
          qList[nq] = gi;
          nq++;
        }
      }
      for (let i = 1; i < nq; i++) {
        const t = qList[i];
        const k = qKey[i];
        let j = i - 1;
        while (j >= 0 && qKey[j] > k) {
          qList[j + 1] = qList[j];
          qKey[j + 1] = qKey[j];
          j--;
        }
        qList[j + 1] = t;
        qKey[j + 1] = k;
      }
      for (let i = 0; i < nq; i++) seed[qList[i]] = i + 1;

      metTr = false;
      for (let f = 0; f < 8; f++) {
        const e = EIGHTHFINALS[f];
        r8[f] = play(quals[e[1]][e[0] - 1], quals[e[3]][e[2] - 1], 0);
      }
      for (let q = 0; q < 4; q++) r4[q] = play(r8[2 * q], r8[2 * q + 1], 1);
      r2[0] = play(r4[0], r4[1], 2);
      r2[1] = play(r4[2], r4[3], 2);
      play(r2[0], r2[1], 3);
      if (metTr) anyTr++;
    }
  };

  let done = 0;
  while (done < N) {
    const step = Math.min(chunk, N - done);
    runIterations(step);
    done += step;
    if (done < N) {
      await yieldToUi();
      if (opts.cancelled?.()) return null;
    }
  }

  const elapsed = performance.now() - t0;
  const groups: Record<string, ProbabilityResult> = {};
  const tables: Record<string, string[]> = {};
  prepared.forEach((p, g) => {
    const n = p.ids.length;
    const probabilities: Record<string, number[]> = {};
    p.ids.forEach((id, i) => {
      probabilities[id] = Array.from({ length: n }, (_, pos) => rankCounts[g][i * n + pos] / N);
    });
    const letter = input.groups[g].letter;
    groups[letter] = { iterationsRun: N, executionTimeMs: elapsed, probabilities };
    tables[letter] = p.order.map((i) => p.ids[i]);
  });

  const rounds: RoundOdds[] = [0, 1, 2, 3].map((r) => {
    const byTeam: Record<string, number> = {};
    globalIds.forEach((id, gi) => {
      if (isTr[gi] && faceTeam[r][gi] > 0) byTeam[id] = faceTeam[r][gi] / N;
    });
    return { reach: reach[r] / N, faceTurkish: faceTr[r] / N, faceTurkishByTeam: byTeam, win: won[r] / N };
  });

  return {
    iterationsRun: N,
    executionTimeMs: elapsed,
    groups,
    tables,
    ours: { qualify: reach[0] / N, anyTurkish: anyTr / N, champion: won[3] / N, rounds },
  };
}
