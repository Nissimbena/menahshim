import type { FullBoxScore, FullBoxTeam, FullBoxPlayer } from "../api/backend";
import type { Player } from "./types";
import { TEAMS, teamName } from "../schedule/teams";
import { t } from "../i18n/i18n";
import { el, esc } from "../ui/dom";
import { playerMedia } from "./recap";

/**
 * "Game data" for a finished game, from the box score stored in our DB:
 *  1. info chips (round, venue, attendance, referees)
 *  2. score by quarter
 *  3. head-to-head team comparison (paired bars, our team always on the start side)
 *  4. full box score, one team at a time (segmented switch), starters first
 */

const fmtTime = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
const pct = (m: number, a: number) => (a ? Math.round((m / a) * 100) : 0);

function teamLabel(team: FullBoxTeam): string {
  const known = TEAMS[team.teamId];
  return known ? teamName(known) : team.name;
}

function teamLogo(team: FullBoxTeam): string {
  const known = TEAMS[team.teamId];
  return known ? `<img class="fb-logo" src="${esc(known.logo)}" alt="" />` : "";
}

export function fullBoxScoreSection(box: FullBoxScore, playerById: (id: string) => Player | undefined): HTMLElement {
  const root = el("div", "full-box");
  const ours = box.teams.find((x) => x.isOurs) ?? box.teams[0];
  const other = box.teams.find((x) => x !== ours) ?? box.teams[1];
  if (!ours || !other) return root;

  root.appendChild(infoChips(box));
  root.appendChild(quarterTable(box));
  root.appendChild(compareBars(ours, other));
  root.appendChild(boxScoreTables(ours, other, playerById));

  const src = el("p", "full-box__source", esc(t(box.source === "euroleague" ? "fullBox.source.euro" : "fullBox.source.basket")));
  root.appendChild(src);
  return root;
}

// ---------------------------------------------------------------- 1. info

function infoChips(box: FullBoxScore): HTMLElement {
  const chips: string[] = [];
  if (box.roundLabel) chips.push(esc(box.roundLabel));
  if (box.venue) chips.push(esc(box.venue));
  if (box.attendance) chips.push(esc(t("fullBox.attendance", { n: box.attendance.toLocaleString() })));
  if (box.referees) chips.push(esc(t("fullBox.referees", { names: box.referees })));
  if (box.observer) chips.push(esc(t("fullBox.observer", { name: box.observer })));
  const list = el("ul", "fb-chips");
  chips.forEach((c) => list.appendChild(el("li", "fb-chip", `<span dir="auto">${c}</span>`)));
  return list;
}

// ---------------------------------------------------------------- 2. quarters

function quarterTable(box: FullBoxScore): HTMLElement {
  const wrap = el("div", "fb-block");
  wrap.innerHTML = `<h3 class="team-stats__sub">${esc(t("fullBox.quarters"))}</h3>`;
  const periods = Math.max(...box.teams.map((x) => x.quarters.length), 0);
  if (!periods) return el("div");
  const head = Array.from({ length: periods }, (_, i) => `<th scope="col">${i < 4 ? i + 1 : esc(t("fullBox.ot"))}</th>`).join("");
  const rows = box.teams
    .map((team) => {
      const opp = box.teams.find((x) => x !== team)!;
      const cells = Array.from({ length: periods }, (_, i) => {
        const v = team.quarters[i] ?? 0;
        const won = v > (opp.quarters[i] ?? 0);
        return `<td${won ? ' class="is-won"' : ""}>${v}</td>`;
      }).join("");
      const finalWon = team.totals.pts > opp.totals.pts;
      return `<tr${team.isOurs ? ' class="is-ours"' : ""}>
        <th scope="row"><span class="fb-team">${teamLogo(team)}<span dir="auto">${esc(teamLabel(team))}</span></span></th>
        ${cells}
        <td class="fb-final num--display${finalWon ? " is-won" : ""}">${team.totals.pts}</td>
      </tr>`;
    })
    .join("");
  const scroller = el("div", "fb-card");
  scroller.innerHTML = `<table class="fb-quarters">
    <thead><tr><th scope="col"><span class="fb-sr">${esc(t("gameStats.col.player"))}</span></th>${head}<th scope="col">${esc(t("fullBox.final"))}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
  wrap.appendChild(scroller);
  return wrap;
}

// ---------------------------------------------------------------- 3. comparison

interface Metric {
  label: string;
  a: number;
  b: number;
  format: (v: number) => string;
  lowerIsBetter?: boolean;
}

function compareBars(ours: FullBoxTeam, other: FullBoxTeam): HTMLElement {
  const wrap = el("div", "fb-block");
  wrap.innerHTML = `<h3 class="team-stats__sub">${esc(t("fullBox.compare"))}</h3>`;
  const num = (v: number) => String(v);
  const percent = (v: number) => `${v}%`;
  const a = ours.totals;
  const b = other.totals;
  const metrics: Metric[] = [
    { label: t("fullBox.m.fg"), a: pct(a.fg2m + a.fg3m, a.fg2a + a.fg3a), b: pct(b.fg2m + b.fg3m, b.fg2a + b.fg3a), format: percent },
    { label: t("fullBox.m.three"), a: pct(a.fg3m, a.fg3a), b: pct(b.fg3m, b.fg3a), format: percent },
    { label: t("fullBox.m.ft"), a: pct(a.ftm, a.fta), b: pct(b.ftm, b.fta), format: percent },
    { label: t("fullBox.m.reb"), a: a.reb, b: b.reb, format: num },
    { label: t("fullBox.m.oreb"), a: a.oreb, b: b.oreb, format: num },
    { label: t("fullBox.m.ast"), a: a.ast, b: b.ast, format: num },
    { label: t("fullBox.m.stl"), a: a.stl, b: b.stl, format: num },
    { label: t("fullBox.m.blk"), a: a.blk, b: b.blk, format: num },
    { label: t("fullBox.m.tov"), a: a.tov, b: b.tov, format: num, lowerIsBetter: true },
    { label: t("fullBox.m.pf"), a: a.pf, b: b.pf, format: num, lowerIsBetter: true },
  ];
  const extra = (label: string, x: number | null, y: number | null, format: (v: number) => string = num) => {
    if (x != null && y != null) metrics.push({ label, a: x, b: y, format });
  };
  extra(t("fullBox.m.paint"), ours.pointsInPaint, other.pointsInPaint);
  extra(t("fullBox.m.second"), ours.secondChancePoints, other.secondChancePoints);
  extra(t("fullBox.m.offTov"), ours.pointsOffTurnovers, other.pointsOffTurnovers);
  extra(t("fullBox.m.lead"), ours.leadSeconds, other.leadSeconds, fmtTime);

  const card = el("div", "fb-card fb-compare");
  card.innerHTML = `<div class="fb-compare__head">
      <span class="fb-team is-ours">${teamLogo(ours)}<span dir="auto">${esc(teamLabel(ours))}</span></span>
      <span class="fb-team">${teamLogo(other)}<span dir="auto">${esc(teamLabel(other))}</span></span>
    </div>`;
  const list = el("ul", "fb-compare__list");
  metrics.forEach((m) => {
    const max = Math.max(m.a, m.b, 1);
    const better = m.a === m.b ? 0 : (m.a > m.b) !== !!m.lowerIsBetter ? 1 : -1;
    list.appendChild(
      el(
        "li",
        "fb-row",
        `<span class="fb-row__v${better === 1 ? " is-better" : ""}">${esc(m.format(m.a))}</span>
         <span class="fb-row__mid">
           <span class="fb-row__label">${esc(m.label)}</span>
           <span class="fb-row__bars" aria-hidden="true">
             <span class="fb-bar fb-bar--ours" style="--w:${Math.round((m.a / max) * 100)}%"></span>
             <span class="fb-bar" style="--w:${Math.round((m.b / max) * 100)}%"></span>
           </span>
         </span>
         <span class="fb-row__v${better === -1 ? " is-better" : ""}">${esc(m.format(m.b))}</span>`,
      ),
    );
  });
  card.appendChild(list);
  wrap.appendChild(card);
  return wrap;
}

// ---------------------------------------------------------------- 4. box score

type Col = { key: string; label: string; full: string; get: (p: FullBoxPlayer) => string | number; top?: (p: FullBoxPlayer) => number };

function columns(): Col[] {
  const c = (key: string, get: Col["get"], top?: Col["top"]): Col => ({ key, label: t(`fullBox.c.${key}`), full: t(`fullBox.c.${key}Full`), get, top });
  return [
    c("min", (p) => fmtTime(p.seconds)),
    c("pts", (p) => p.pts, (p) => p.pts),
    c("fg", (p) => `${p.fg2m + p.fg3m}/${p.fg2a + p.fg3a}`),
    c("three", (p) => `${p.fg3m}/${p.fg3a}`),
    c("ft", (p) => `${p.ftm}/${p.fta}`),
    c("oreb", (p) => p.oreb, (p) => p.oreb),
    c("dreb", (p) => p.dreb, (p) => p.dreb),
    c("reb", (p) => p.reb, (p) => p.reb),
    c("ast", (p) => p.ast, (p) => p.ast),
    c("stl", (p) => p.stl, (p) => p.stl),
    c("blk", (p) => p.blk, (p) => p.blk),
    c("tov", (p) => p.tov),
    c("pf", (p) => p.pf),
    c("eff", (p) => p.eff, (p) => p.eff),
    c("pm", (p) => (p.plusMinus == null ? "–" : p.plusMinus > 0 ? `+${p.plusMinus}` : String(p.plusMinus))),
  ];
}

function boxScoreTables(
  ours: FullBoxTeam,
  other: FullBoxTeam,
  playerById: (id: string) => Player | undefined,
): HTMLElement {
  const wrap = el("div", "fb-block");
  wrap.innerHTML = `<h3 class="team-stats__sub" id="fb-box-title">${esc(t("fullBox.boxScore"))}</h3>`;

  const switcher = el("div", "segmented fb-switch");
  switcher.setAttribute("role", "group");
  switcher.setAttribute("aria-label", t("fullBox.boxScore"));
  const holder = el("div", "fb-table-holder");
  let current = ours;

  const render = () => {
    switcher.querySelectorAll<HTMLButtonElement>(".segmented__btn").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.side === current.side)));
    holder.innerHTML = "";
    holder.appendChild(teamTable(current, playerById));
  };
  [ours, other].forEach((team) => {
    const btn = el("button", "segmented__btn", `${teamLogo(team)}<span dir="auto">${esc(teamLabel(team))}</span>`);
    btn.type = "button";
    btn.dataset.side = team.side;
    btn.addEventListener("click", () => {
      current = team;
      render();
    });
    switcher.appendChild(btn);
  });
  wrap.append(switcher, holder);
  render();
  return wrap;
}

function teamTable(team: FullBoxTeam, playerById: (id: string) => Player | undefined): HTMLElement {
  const scroller = el("div", "box-score__scroll fb-scroll");
  scroller.tabIndex = 0;
  scroller.setAttribute("role", "region");
  scroller.setAttribute("aria-labelledby", "fb-box-title");

  const cols = columns();
  const played = team.players.filter((p) => p.seconds > 0);
  const dnp = team.players.filter((p) => p.seconds <= 0);
  const starters = played.filter((p) => p.starter).sort((x, y) => y.seconds - x.seconds);
  const bench = played.filter((p) => !p.starter).sort((x, y) => y.seconds - x.seconds);

  const best: Record<string, number> = {};
  cols.forEach((c) => {
    if (c.top) best[c.key] = Math.max(...played.map(c.top));
  });

  const head = cols.map((c) => `<th scope="col" abbr="${esc(c.full)}" title="${esc(c.full)}">${esc(c.label)}</th>`).join("");
  const colSpan = cols.length + 1;

  const row = (p: FullBoxPlayer, didNotPlay = false) => {
    const ourPlayer = p.playerId ? playerById(p.playerId) : undefined;
    const media = ourPlayer ? playerMedia(ourPlayer, "sm") : `<span class="fb-num">${esc(p.jersey || "")}</span>`;
    const num = ourPlayer ? `<span class="box-score__num">#${esc(p.jersey || String(ourPlayer.jerseyNumber))}</span> ` : "";
    const cells = didNotPlay
      ? `<td colspan="${cols.length}" class="fb-dnp">${esc(t("fullBox.dnp"))}</td>`
      : cols
          .map((c) => {
            const isTop = c.top && c.top(p) > 0 && c.top(p) === best[c.key];
            return `<td${isTop ? ' class="is-top"' : ""}>${esc(String(c.get(p)))}</td>`;
          })
          .join("");
    return `<tr${didNotPlay ? ' class="is-dnp"' : ""}>
      <th scope="row"><span class="box-score__player">${media}<span class="fb-pname">${num}<span dir="auto">${esc(p.name)}</span></span></span></th>
      ${cells}
    </tr>`;
  };
  const divider = (label: string) => `<tr class="fb-divider"><th colspan="${colSpan}" scope="colgroup">${esc(label)}</th></tr>`;

  const tot = team.totals;
  const totals = cols
    .map((c) => {
      switch (c.key) {
        case "min":
          return "<td></td>";
        case "fg":
          return `<td>${tot.fg2m + tot.fg3m}/${tot.fg2a + tot.fg3a} <span class="box-score__pct">${pct(tot.fg2m + tot.fg3m, tot.fg2a + tot.fg3a)}%</span></td>`;
        case "three":
          return `<td>${tot.fg3m}/${tot.fg3a} <span class="box-score__pct">${pct(tot.fg3m, tot.fg3a)}%</span></td>`;
        case "ft":
          return `<td>${tot.ftm}/${tot.fta} <span class="box-score__pct">${pct(tot.ftm, tot.fta)}%</span></td>`;
        case "pm":
          return "<td></td>";
        default:
          return `<td>${(tot as unknown as Record<string, number>)[c.key] ?? ""}</td>`;
      }
    })
    .join("");

  const body =
    divider(t("fullBox.starters")) + starters.map((p) => row(p)).join("") +
    (bench.length ? divider(t("fullBox.bench")) + bench.map((p) => row(p)).join("") : "") +
    (dnp.length ? divider(t("fullBox.dnpGroup")) + dnp.map((p) => row(p, true)).join("") : "");

  scroller.innerHTML = `<table class="box-score__table fb-table">
      <thead><tr><th scope="col">${esc(t("gameStats.col.player"))}</th>${head}</tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr><th scope="row">${esc(t("gameStats.total"))}</th>${totals}</tr></tfoot>
    </table>`;
  return scroller;
}
