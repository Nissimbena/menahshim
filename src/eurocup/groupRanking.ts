/**
 * Group ranking by the EuroCup bylaws (Article 19), a port of the backend's table logic:
 * most wins, then fewer games played (19.2), then head-to-head among the tied teams when each pair has met twice
 * (wins, then point difference between them), then overall point difference / points / goal average.
 *
 * Games picked in the calculator have a known winner but no score: they count as wins and as meetings, and
 * add nothing to the point differences.
 */

export interface GameResult {
  home: string;
  away: string;
  homeScore: number;
  awayScore: number;
  homeWon: boolean;
  /** A pick from the calculator: the winner is known, the margin is not. */
  unknownMargin?: boolean;
}

export function rankGroup(codes: string[], games: GameResult[]): string[] {
  const played: Record<string, number> = {};
  const wins: Record<string, number> = {};
  const pf: Record<string, number> = {};
  const pa: Record<string, number> = {};
  const avg: Record<string, number> = {};
  for (const c of codes) {
    played[c] = 0;
    wins[c] = 0;
    pf[c] = 0;
    pa[c] = 0;
    avg[c] = 0;
  }

  for (const g of games) {
    for (const [club, mine, theirs, won] of [
      [g.home, g.homeScore, g.awayScore, g.homeWon],
      [g.away, g.awayScore, g.homeScore, !g.homeWon],
    ] as [string, number, number, boolean][]) {
      if (!(club in played)) continue;
      played[club]++;
      if (won) wins[club]++;
      if (g.unknownMargin) continue;
      pf[club] += mine;
      pa[club] += theirs;
      avg[club] += theirs ? mine / theirs : 0;
    }
  }

  const diff = (c: string) => pf[c] - pa[c];
  // Overall criteria, best first: difference, points scored, goal average (5 decimals).
  const overall = (a: string, b: string) =>
    diff(b) - diff(a) || pf[b] - pf[a] || Number(avg[b].toFixed(5)) - Number(avg[a].toFixed(5));

  const resolve = (tied: string[]): string[] => {
    if (tied.length <= 1) return [...tied];
    const set = new Set(tied);
    const mutual = games.filter((g) => set.has(g.home) && set.has(g.away));

    // Head-to-head only counts once every pair has met twice (home and away).
    const pairs = new Map<string, number>();
    for (let i = 0; i < tied.length; i++) for (let j = i + 1; j < tied.length; j++) pairs.set([tied[i], tied[j]].sort().join("|"), 0);
    for (const g of mutual) {
      const key = [g.home, g.away].sort().join("|");
      pairs.set(key, (pairs.get(key) ?? 0) + 1);
    }
    if ([...pairs.values()].some((n) => n < 2)) return [...tied].sort(overall);

    const w: Record<string, number> = {};
    const d: Record<string, number> = {};
    for (const c of tied) {
      w[c] = 0;
      d[c] = 0;
    }
    for (const g of mutual) {
      if (g.homeWon) w[g.home]++;
      else w[g.away]++;
      if (!g.unknownMargin) {
        d[g.home] += g.homeScore - g.awayScore;
        d[g.away] += g.awayScore - g.homeScore;
      }
    }

    const out: string[] = [];
    const winValues = [...new Set(Object.values(w))].sort((a, b) => b - a);
    for (const wv of winValues) {
      const group = tied.filter((c) => w[c] === wv);
      if (group.length < tied.length) {
        out.push(...resolve(group));
        continue;
      }
      const diffValues = [...new Set(Object.values(d))].sort((a, b) => b - a);
      for (const dv of diffValues) {
        const sub = tied.filter((c) => d[c] === dv);
        out.push(...(sub.length < tied.length ? resolve(sub) : [...sub].sort(overall)));
      }
    }
    return out;
  };

  // Most wins first; among equal wins the team with fewer games played ranks higher (19.2).
  const keys = [...new Set(codes.map((c) => `${-wins[c]}|${played[c]}`))].sort((a, b) => {
    const [aw, ap] = a.split("|").map(Number);
    const [bw, bp] = b.split("|").map(Number);
    return aw - bw || ap - bp;
  });
  const ordered: string[] = [];
  for (const key of keys) ordered.push(...resolve(codes.filter((c) => `${-wins[c]}|${played[c]}` === key)));
  return ordered;
}
