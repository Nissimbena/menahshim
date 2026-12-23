import type { Player } from "../prediction/types";
import type { PlayerGameLine } from "../api/backend";
import { TEAMS, teamName } from "../schedule/teams";
import { t, tDynamic } from "../i18n/i18n";
import { screenHeader } from "../ui/ScreenHeader";
import { icon } from "../ui/icons";
import { el, esc } from "../ui/dom";
import { playerMedia, playerNameHTML } from "../prediction/recap";
import { ageOf, averages, fmt, fmtSeconds, inKind, KINDS, type Kind } from "./stats";
import { trendSection, type TrendKey } from "./trendChart";
import { playerUrl, setPlayerInUrl, shareGameButton } from "../ui/gameLink";

export interface PlayerHandlers {
  onBack: () => void;
  onOpenGame: (gameId: string) => void;
  onCompare: (player: Player) => void;
}

/** One player: season averages first, then every game he played. */
export class PlayerScreen {
  private container: HTMLElement;
  private handlers: PlayerHandlers;
  private player: Player | null = null;
  private lines: PlayerGameLine[] = [];
  private kind: Kind = "all";
  private trendKey: TrendKey = "pts";

  constructor(container: HTMLElement, handlers: PlayerHandlers) {
    this.container = container;
    this.handlers = handlers;
  }

  show(player: Player, lines: PlayerGameLine[]) {
    this.player = player;
    this.lines = lines;
    this.kind = "all";
    this.trendKey = "pts";
    setPlayerInUrl(player.id);
    this.container.classList.remove("hidden");
    this.render();
  }

  hide() {
    this.container.classList.add("hidden");
  }

  private render() {
    const p = this.player;
    if (!p) return;
    this.container.innerHTML = "";
    const page = el("div", "screen screen--wide player-page");
    page.appendChild(screenHeader({ title: tDynamic(p.name), subtitle: t("roster.playerSub"), onBack: this.handlers.onBack }));
    page.appendChild(this.hero(p));

    const filtered = this.lines.filter((l) => inKind(l, this.kind));
    page.appendChild(this.kindSwitch());

    const avg = averages(filtered);
    const averagesSection = el("section", "player-page__section");
    averagesSection.innerHTML = `<h2 class="game-page__h">${esc(t("roster.averages"))}</h2>`;
    averagesSection.appendChild(avg ? this.averageTiles(avg) : el("p", "game-page__none", esc(t("roster.noGamesKind"))));
    page.appendChild(averagesSection);

    page.appendChild(
      trendSection({
        lines: filtered,
        initial: this.trendKey,
        onKey: (k) => (this.trendKey = k),
        onOpenGame: this.handlers.onOpenGame,
      }),
    );

    const logSection = el("section", "player-page__section");
    logSection.innerHTML = `<h2 class="game-page__h">${esc(t("roster.gameLog"))}</h2>`;
    logSection.appendChild(filtered.length ? this.gameLog(filtered) : el("p", "game-page__none", esc(t("roster.noGamesKind"))));
    page.appendChild(logSection);

    this.container.appendChild(page);
  }

  private hero(p: Player): HTMLElement {
    const age = ageOf(p.birthDate);
    const bits = [
      tDynamic(p.position),
      p.height ? `${p.height.toFixed(2)} ${t("roster.meters")}` : "",
      age != null ? t("roster.age", { n: age }) : "",
      p.citizenship ? tDynamic(p.citizenship) : "",
    ].filter(Boolean);
    const hero = el(
      "div",
      "pl-hero",
      `<div class="pl-hero__media">${playerMedia(p, "lg")}</div>
       <div class="pl-hero__body">
         <span class="pl-hero__num num--display">#${p.jerseyNumber}</span>
         ${playerNameHTML(p)}
         <ul class="pl-hero__meta">${bits.map((b) => `<li dir="auto">${esc(b)}</li>`).join("")}</ul>
       </div>`,
    );
    const compare = el("button", "btn btn--secondary pl-hero__compare", `${icon("zap", { size: "sm" })}<span>${esc(t("roster.compareWith"))}</span>`);
    compare.type = "button";
    compare.addEventListener("click", () => this.handlers.onCompare(p));
    hero.querySelector(".pl-hero__body")!.appendChild(compare);
    hero.querySelector(".pl-hero__body")!.appendChild(
      shareGameButton({ url: playerUrl(p.id), text: tDynamic(p.name), labeled: true, className: "pl-hero__share" }),
    );
    return hero;
  }

  private kindSwitch(): HTMLElement {
    const sw = el("div", "segmented player-page__kinds");
    sw.setAttribute("role", "group");
    sw.setAttribute("aria-label", t("roster.competition"));
    KINDS.forEach((k) => {
      const count = this.lines.filter((l) => inKind(l, k) && l.seconds > 0).length;
      if (k !== "all" && count === 0) return;
      const b = el("button", "segmented__btn", esc(t(`roster.kind.${k}`)));
      b.type = "button";
      b.setAttribute("aria-pressed", String(this.kind === k));
      b.addEventListener("click", () => {
        this.kind = k;
        this.render();
      });
      sw.appendChild(b);
    });
    return sw;
  }

  private averageTiles(a: NonNullable<ReturnType<typeof averages>>): HTMLElement {
    const wrap = el("div", "pl-avg");
    const big: [string, string][] = [
      [t("roster.m.pts"), fmt(a.pts)],
      [t("roster.m.reb"), fmt(a.reb)],
      [t("roster.m.ast"), fmt(a.ast)],
      [t("roster.m.stl"), fmt(a.stl)],
      [t("roster.m.blk"), fmt(a.blk)],
      [t("roster.m.min"), fmt(a.min)],
    ];
    const bigList = el("ul", "pl-avg__big");
    big.forEach(([label, v]) => bigList.appendChild(el("li", "stat-tile", `<span class="stat-tile__value num--display">${v}</span><span class="stat-tile__label">${esc(label)}</span>`)));
    wrap.appendChild(bigList);

    const small: [string, string][] = [
      [t("roster.m.fg"), `${fmt(a.fgPct, 0, true)} <small>${a.fgmTotal}/${a.fgaTotal}</small>`],
      [t("roster.m.three"), `${fmt(a.fg3Pct, 0, true)} <small>${a.fg3mTotal}/${a.fg3aTotal}</small>`],
      [t("roster.m.ft"), `${fmt(a.ftPct, 0, true)} <small>${a.ftmTotal}/${a.ftaTotal}</small>`],
      [t("roster.m.eff"), fmt(a.eff)],
      [t("roster.m.tov"), fmt(a.tov)],
      [t("roster.m.pm"), a.plusMinus == null ? "–" : `<bdi>${a.plusMinus > 0 ? "+" : ""}${fmt(a.plusMinus)}</bdi>`],
      [t("roster.gamesLabel"), `${a.games} <small>${esc(t("roster.startedN", { n: a.started }))}</small>`],
      [t("roster.bestGame"), `${a.bestPts} <small>${esc(t("roster.m.pts"))}</small>`],
    ];
    const smallList = el("ul", "pl-avg__small");
    small.forEach(([label, v]) => smallList.appendChild(el("li", "pl-chip", `<span class="pl-chip__l">${esc(label)}</span><span class="pl-chip__v">${v}</span>`)));
    wrap.appendChild(smallList);
    return wrap;
  }

  private gameLog(lines: PlayerGameLine[]): HTMLElement {
    const scroller = el("div", "box-score__scroll fb-scroll");
    scroller.tabIndex = 0;
    scroller.setAttribute("role", "region");
    scroller.setAttribute("aria-label", t("roster.gameLog"));
    const cols: { l: string; full: string; get: (g: PlayerGameLine) => string | number; top?: (g: PlayerGameLine) => number }[] = [
      { l: t("fullBox.c.min"), full: t("fullBox.c.minFull"), get: (g) => fmtSeconds(g.seconds) },
      { l: t("fullBox.c.pts"), full: t("fullBox.c.ptsFull"), get: (g) => g.pts, top: (g) => g.pts },
      { l: t("fullBox.c.reb"), full: t("fullBox.c.rebFull"), get: (g) => g.reb, top: (g) => g.reb },
      { l: t("fullBox.c.ast"), full: t("fullBox.c.astFull"), get: (g) => g.ast, top: (g) => g.ast },
      { l: t("fullBox.c.stl"), full: t("fullBox.c.stlFull"), get: (g) => g.stl, top: (g) => g.stl },
      { l: t("fullBox.c.blk"), full: t("fullBox.c.blkFull"), get: (g) => g.blk, top: (g) => g.blk },
      { l: t("fullBox.c.tov"), full: t("fullBox.c.tovFull"), get: (g) => g.tov },
      { l: t("fullBox.c.fg"), full: t("fullBox.c.fgFull"), get: (g) => `${g.fg2m + g.fg3m}/${g.fg2a + g.fg3a}` },
      { l: t("fullBox.c.three"), full: t("fullBox.c.threeFull"), get: (g) => `${g.fg3m}/${g.fg3a}` },
      { l: t("fullBox.c.ft"), full: t("fullBox.c.ftFull"), get: (g) => `${g.ftm}/${g.fta}` },
      { l: t("fullBox.c.eff"), full: t("fullBox.c.effFull"), get: (g) => g.eff, top: (g) => g.eff },
      { l: t("fullBox.c.pm"), full: t("fullBox.c.pmFull"), get: (g) => (g.plusMinus == null ? "–" : g.plusMinus > 0 ? `+${g.plusMinus}` : g.plusMinus) },
    ];
    const played = lines.filter((g) => g.seconds > 0);
    const best: Record<number, number> = {};
    cols.forEach((c, i) => {
      if (c.top) best[i] = Math.max(...played.map(c.top));
    });
    const head = cols.map((c) => `<th scope="col" abbr="${esc(c.full)}" title="${esc(c.full)}">${esc(c.l)}</th>`).join("");
    const rows = lines
      .slice()
      .reverse()
      .map((g) => {
        const opp = TEAMS[g.opponentId];
        const win = g.ourScore > g.opponentScore;
        const dnp = g.seconds <= 0;
        const cells = dnp
          ? `<td colspan="${cols.length}" class="fb-dnp">${esc(t("fullBox.dnp"))}</td>`
          : cols.map((c, i) => `<td${c.top && c.top(g) > 0 && c.top(g) === best[i] ? ' class="is-top"' : ""}>${esc(String(c.get(g)))}</td>`).join("");
        return `<tr class="pl-log__row${dnp ? " is-dnp" : ""}" data-game="${esc(g.gameId)}" tabindex="0">
          <th scope="row"><span class="pl-log__game">
            ${opp ? `<span class="logo-disc logo-disc--sm"><img src="${esc(opp.logo)}" alt="" /></span>` : ""}
            <span><span class="pl-log__opp" dir="auto">${esc(opp ? teamName(opp) : g.opponentId)}</span>
            <span class="pl-log__meta"><span class="pl-log__date">${esc(g.date)}</span> <span class="pl-log__sep">·</span> <span class="pl-log__res"><b class="${win ? "is-win" : "is-loss"}">${win ? t("roster.win") : t("roster.loss")}</b> ${g.ourScore}-${g.opponentScore}</span></span></span>
          </span></th>${cells}</tr>`;
      })
      .join("");
    scroller.innerHTML = `<table class="box-score__table fb-table pl-log">
      <thead><tr><th scope="col">${esc(t("roster.gameCol"))}</th>${head}</tr></thead><tbody>${rows}</tbody></table>`;
    scroller.querySelectorAll<HTMLElement>(".pl-log__row").forEach((row) => {
      const go = () => this.handlers.onOpenGame(row.dataset.game!);
      row.addEventListener("click", go);
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter") go();
      });
    });
    return scroller;
  }
}
