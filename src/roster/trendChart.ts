import type { PlayerGameLine } from "../api/backend";
import { TEAMS, teamName } from "../schedule/teams";
import { t } from "../i18n/i18n";
import { el, esc } from "../ui/dom";

export type TrendKey =
  | "pts"
  | "reb"
  | "ast"
  | "stl"
  | "blk"
  | "tov"
  | "min"
  | "fgPct"
  | "fg3Pct"
  | "ftPct"
  | "eff"
  | "plusMinus";

interface TrendMetric {
  key: TrendKey;
  labelKey: string;
  value: (l: PlayerGameLine) => number | null;
  /** Percentages: made/attempted, so averages are pooled instead of a mean of percentages. */
  parts?: (l: PlayerGameLine) => [number, number];
  lowerIsBetter?: boolean;
  percent?: boolean;
  digits?: number;
}

const pctOf = (made: number, att: number) => (att > 0 ? (made / att) * 100 : null);

const METRICS: TrendMetric[] = [
  { key: "pts", labelKey: "roster.m.pts", value: (l) => l.pts },
  { key: "reb", labelKey: "roster.m.reb", value: (l) => l.reb },
  { key: "ast", labelKey: "roster.m.ast", value: (l) => l.ast },
  { key: "stl", labelKey: "roster.m.stl", value: (l) => l.stl },
  { key: "blk", labelKey: "roster.m.blk", value: (l) => l.blk },
  { key: "tov", labelKey: "roster.m.tov", value: (l) => l.tov, lowerIsBetter: true },
  { key: "min", labelKey: "roster.m.min", value: (l) => l.seconds / 60, digits: 1 },
  {
    key: "fgPct",
    labelKey: "roster.m.fg",
    value: (l) => pctOf(l.fg2m + l.fg3m, l.fg2a + l.fg3a),
    parts: (l) => [l.fg2m + l.fg3m, l.fg2a + l.fg3a],
    percent: true,
  },
  {
    key: "fg3Pct",
    labelKey: "roster.m.three",
    value: (l) => pctOf(l.fg3m, l.fg3a),
    parts: (l) => [l.fg3m, l.fg3a],
    percent: true,
  },
  {
    key: "ftPct",
    labelKey: "roster.m.ft",
    value: (l) => pctOf(l.ftm, l.fta),
    parts: (l) => [l.ftm, l.fta],
    percent: true,
  },
  { key: "eff", labelKey: "roster.m.eff", value: (l) => l.eff },
  { key: "plusMinus", labelKey: "roster.m.pm", value: (l) => l.plusMinus },
];

const dateKey = (d: string) => d.split("/").reverse().join("");

/** Average of a window of games: pooled for percentages, a plain mean otherwise. */
function windowAvg(m: TrendMetric, lines: PlayerGameLine[]): number | null {
  if (m.parts) {
    let made = 0;
    let att = 0;
    lines.forEach((l) => {
      const [a, b] = m.parts!(l);
      made += a;
      att += b;
    });
    return pctOf(made, att);
  }
  const vals = lines.map(m.value).filter((v): v is number => v != null);
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
}

function fmtVal(m: TrendMetric, v: number | null): string {
  if (v == null) return "–";
  const digits = m.digits ?? (Number.isInteger(v) ? 0 : 1);
  const s = m.percent ? `${v.toFixed(0)}%` : v.toFixed(digits);
  return m.key === "plusMinus" && v > 0 ? `+${s}` : s;
}

function fmtAvg(m: TrendMetric, v: number | null): string {
  if (v == null) return "–";
  const s = m.percent ? `${v.toFixed(0)}%` : v.toFixed(1);
  return m.key === "plusMinus" && v > 0 ? `+${s}` : s;
}

function niceTicks(min: number, max: number): number[] {
  const span = Math.max(max - min, 1);
  const rough = span / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * pow).find((s) => s >= rough) ?? pow * 10;
  const ticks: number[] = [];
  for (let v = Math.floor(min / step) * step; v <= max + step * 0.001; v += step) ticks.push(Number(v.toFixed(6)));
  return ticks;
}

function chartSVG(m: TrendMetric, played: PlayerGameLine[], seasonAvg: number | null): string {
  const W = Math.min(640, Math.max(300, window.innerWidth - 64));
  const H = W < 500 ? 230 : 260;
  const left = 36;
  const right = 12;
  const top = 22;
  const bottom = 34;
  const n = played.length;

  const vals = played.map(m.value);
  const moving = played.map((_, i) => windowAvg(m, played.slice(Math.max(0, i - 2), i + 1)));
  const all = [...vals, ...moving, seasonAvg].filter((v): v is number => v != null);
  let lo = Math.min(0, ...all);
  let hi = Math.max(m.percent ? 100 : 0, ...all);
  if (m.percent) {
    lo = 0;
    hi = 100;
  }
  const ticks = niceTicks(lo, hi);
  lo = Math.min(lo, ticks[0]);
  hi = Math.max(hi, ticks[ticks.length - 1]);
  const y = (v: number) => top + ((hi - v) / (hi - lo || 1)) * (H - top - bottom);
  const slot = (W - left - right) / n;
  const x = (i: number) => left + slot * (i + 0.5);
  const barW = Math.min(34, slot * 0.62);
  const zeroY = y(Math.max(lo, Math.min(0, hi)));

  const grid = ticks
    .map(
      (tk) =>
        `<line class="trend-grid" x1="${left}" x2="${W - right}" y1="${y(tk).toFixed(1)}" y2="${y(tk).toFixed(1)}" />` +
        `<text class="trend-axis" x="${left - 6}" y="${(y(tk) + 3.5).toFixed(1)}" text-anchor="end">${m.percent ? `${tk}%` : tk}</text>`,
    )
    .join("");

  const labelEvery = Math.max(1, Math.ceil(n / 9));
  const showValues = n <= 16;
  const bars = played
    .map((g, i) => {
      const v = vals[i];
      const opp = TEAMS[g.opponentId];
      const win = g.ourScore > g.opponentScore;
      const tip = `${g.date} · ${opp ? teamName(opp) : g.opponentId} · ${win ? t("roster.win") : t("roster.loss")} ${g.ourScore}-${g.opponentScore}${
        m.parts ? ` · ${m.parts(g)[0]}/${m.parts(g)[1]}` : ""
      } · ${fmtVal(m, v)}`;
      const dateLabel =
        i % labelEvery === 0 || i === n - 1
          ? `<text class="trend-axis" x="${x(i).toFixed(1)}" y="${H - 12}" text-anchor="middle">${esc(g.date.slice(0, 5))}</text>`
          : "";
      if (v == null) {
        return `<g class="trend-game" data-game="${esc(g.gameId)}"><title>${esc(tip)}</title><rect class="trend-hit" x="${(x(i) - slot / 2).toFixed(1)}" y="${top}" width="${slot.toFixed(1)}" height="${H - top - bottom}" />${dateLabel}</g>`;
      }
      const better = seasonAvg == null ? true : m.lowerIsBetter ? v <= seasonAvg : v >= seasonAvg;
      const yy = y(v);
      const h = Math.max(Math.abs(yy - zeroY), 1.5);
      const by = v >= 0 ? zeroY - h : zeroY;
      const label = showValues
        ? `<text class="trend-val" x="${x(i).toFixed(1)}" y="${(v >= 0 ? by - 5 : by + h + 12).toFixed(1)}" text-anchor="middle">${fmtVal(m, v)}</text>`
        : "";
      return `<g class="trend-game" data-game="${esc(g.gameId)}"><title>${esc(tip)}</title>
        <rect class="trend-hit" x="${(x(i) - slot / 2).toFixed(1)}" y="${top}" width="${slot.toFixed(1)}" height="${H - top - bottom}" />
        <rect class="trend-bar${better ? " is-good" : ""}" x="${(x(i) - barW / 2).toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" />
        ${label}${dateLabel}</g>`;
    })
    .join("");

  let path = "";
  let pen = false;
  moving.forEach((v, i) => {
    if (v == null) {
      pen = false;
      return;
    }
    path += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)} `;
    pen = true;
  });
  const dots = moving
    .map((v, i) => (v == null ? "" : `<circle class="trend-dot" cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3.5" />`))
    .join("");

  const avgLine =
    seasonAvg == null
      ? ""
      : `<line class="trend-avg" x1="${left}" x2="${W - right}" y1="${y(seasonAvg).toFixed(1)}" y2="${y(seasonAvg).toFixed(1)}" />`;
  const zeroLine = lo < 0 ? `<line class="trend-zero" x1="${left}" x2="${W - right}" y1="${zeroY.toFixed(1)}" y2="${zeroY.toFixed(1)}" />` : "";

  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t(m.labelKey))}">${grid}${zeroLine}${bars}${avgLine}<path class="trend-line" d="${path.trim()}" />${dots}</svg>`;
}

/** Trend over the season: one tab per stat, a bar per game, a 3-game moving average and the season average. */
export function trendSection(opts: {
  lines: PlayerGameLine[];
  initial: TrendKey;
  onKey: (key: TrendKey) => void;
  onOpenGame: (gameId: string) => void;
}): HTMLElement {
  const section = el("section", "player-page__section trend");
  section.innerHTML = `<h2 class="game-page__h">${esc(t("roster.trends"))}</h2>`;
  const played = opts.lines.filter((l) => l.seconds > 0).sort((a, b) => dateKey(a.date).localeCompare(dateKey(b.date)));
  if (played.length < 2) {
    section.appendChild(el("p", "game-page__none", esc(t("roster.trendFew"))));
    return section;
  }

  let key = opts.initial;
  const tabs = el("div", "segmented segmented--sm trend__tabs");
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", t("roster.trends"));
  const card = el("div", "fb-card trend__card");
  section.append(tabs, card);

  const draw = () => {
    const m = METRICS.find((x) => x.key === key)!;
    tabs.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === key)));

    const season = windowAvg(m, played);
    const last5 = windowAvg(m, played.slice(-5));
    const vals = played.map((g) => ({ g, v: m.value(g) })).filter((r): r is { g: PlayerGameLine; v: number } => r.v != null);
    const best = vals.length ? (m.lowerIsBetter ? vals.reduce((a, b) => (b.v < a.v ? b : a)) : vals.reduce((a, b) => (b.v > a.v ? b : a))) : null;

    let delta = "";
    if (season != null && last5 != null && played.length > 5) {
      const diff = last5 - season;
      const flat = Math.abs(diff) < (m.percent ? 0.5 : 0.05);
      const improving = m.lowerIsBetter ? diff < 0 : diff > 0;
      const shown = `${diff > 0 ? "+" : ""}${diff.toFixed(m.percent ? 0 : 1)}`;
      delta = flat
        ? `<span class="trend__delta">${esc(t("roster.trendFlat"))}</span>`
        : `<span class="trend__delta ${improving ? "is-up" : "is-down"}"><bdi>${diff > 0 ? "▲" : "▼"} ${shown}</bdi></span>`;
    }

    card.innerHTML = `
      <div class="trend__chart" dir="ltr">${chartSVG(m, played, season)}</div>
      <ul class="trend__legend">
        <li><i class="trend__sw trend__sw--bar"></i>${esc(t("roster.trendPerGame"))}</li>
        <li><i class="trend__sw trend__sw--line"></i>${esc(t("roster.trendMoving"))}</li>
        <li><i class="trend__sw trend__sw--avg"></i>${esc(t("roster.trendSeason"))}</li>
      </ul>
      <ul class="trend__facts">
        <li><span class="trend__fact-l">${esc(t("roster.trendSeason"))}</span><span class="trend__fact-v"><bdi dir="ltr">${fmtAvg(m, season)}</bdi></span></li>
        <li><span class="trend__fact-l">${esc(t("roster.trendLast5"))}</span><span class="trend__fact-v"><bdi dir="ltr">${fmtAvg(m, last5)}</bdi> ${delta}</span></li>
        <li><span class="trend__fact-l">${esc(t("roster.trendBest"))}</span><span class="trend__fact-v"><bdi dir="ltr">${best ? fmtVal(m, best.v) : "–"}</bdi> <small>${best ? esc(best.g.date.slice(0, 5)) : ""}</small></span></li>
      </ul>`;
    card.querySelectorAll<SVGGElement>(".trend-game").forEach((g) => {
      g.addEventListener("click", () => opts.onOpenGame(g.dataset.game!));
    });
  };

  METRICS.forEach((m) => {
    const b = el("button", "segmented__btn", esc(t(m.labelKey)));
    b.type = "button";
    b.dataset.key = m.key;
    b.addEventListener("click", () => {
      key = m.key;
      opts.onKey(key);
      draw();
    });
    tabs.appendChild(b);
  });
  draw();
  return section;
}
