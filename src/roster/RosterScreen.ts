import type { Player } from "../prediction/types";
import { getPlayerGames, type PlayerGameLine } from "../api/backend";
import { t, tDynamic } from "../i18n/i18n";
import { screenHeader, skeleton } from "../ui/ScreenHeader";
import { icon } from "../ui/icons";
import { el, esc } from "../ui/dom";
import { playerMedia, playerNameHTML } from "../prediction/recap";
import { averages, fmt, loadPlayerGames } from "./stats";
import { playerUrl } from "../ui/gameLink";

export interface RosterHandlers {
  onBack: () => void;
  onOpenPlayer: (player: Player, lines: PlayerGameLine[]) => void;
  onCompare: () => void;
}

/** "סגל": every player as a card with his season averages; tap one for his page. */
export class RosterScreen {
  private container: HTMLElement;
  private players: Player[];
  private handlers: RosterHandlers;
  private lines: PlayerGameLine[] | null = null;
  private failed = false;

  constructor(container: HTMLElement, players: Player[], handlers: RosterHandlers) {
    this.container = container;
    this.players = players;
    this.handlers = handlers;
  }

  show() {
    this.container.classList.remove("hidden");
    this.render();
    if (this.lines) return;
    loadPlayerGames(getPlayerGames)
      .then((lines) => {
        this.lines = lines;
        this.failed = false;
        this.render();
      })
      .catch((err) => {
        console.warn("Could not load player stats:", err);
        this.failed = true;
        this.render();
      });
  }

  hide() {
    this.container.classList.add("hidden");
  }

  private linesOf(id: string): PlayerGameLine[] {
    return (this.lines ?? []).filter((l) => l.playerId === id);
  }

  private render() {
    this.container.innerHTML = "";
    const page = el("div", "screen screen--wide roster");
    page.appendChild(screenHeader({ title: t("roster.title"), subtitle: t("roster.subtitle"), onBack: this.handlers.onBack }));

    const compare = el("button", "btn btn--secondary roster__compare", `${icon("zap", { size: "sm" })}<span>${esc(t("roster.compareBtn"))}</span>`);
    compare.type = "button";
    compare.addEventListener("click", () => this.handlers.onCompare());
    page.appendChild(compare);

    if (!this.players.length) {
      page.appendChild(skeleton("cards", 3));
    } else {
      const grid = el("ul", "roster-grid");
      this.players
        .slice()
        .sort((a, b) => a.jerseyNumber - b.jerseyNumber)
        .forEach((p) => grid.appendChild(this.card(p)));
      page.appendChild(grid);
    }
    if (this.failed) page.appendChild(el("p", "roster__note", esc(t("roster.statsError"))));
    this.container.appendChild(page);
  }

  private card(p: Player): HTMLElement {
    const lines = this.linesOf(p.id);
    const avg = averages(lines);
    const stat = (label: string, v: number | undefined) =>
      `<span class="rc-stat"><span class="rc-stat__v num--display">${avg && v !== undefined ? fmt(v) : "–"}</span><span class="rc-stat__l">${esc(label)}</span></span>`;
    const li = el("li", "roster-card-wrap");
    const btn = el(
      "a",
      "roster-card",
      `<span class="roster-card__media">${playerMedia(p, "lg")}<span class="roster-card__num num--display">${p.jerseyNumber}</span></span>
       <span class="roster-card__body">
         ${playerNameHTML(p)}
         <span class="roster-card__pos">${esc(tDynamic(p.position))}</span>
         <span class="roster-card__stats">
           ${stat(t("roster.m.pts"), avg?.pts)}${stat(t("roster.m.reb"), avg?.reb)}${stat(t("roster.m.ast"), avg?.ast)}
         </span>
         <span class="roster-card__games">${avg ? esc(t("roster.gamesPlayed", { n: avg.games })) : this.lines ? esc(t("roster.noGames")) : ""}</span>
       </span>`,
    );
    btn.href = playerUrl(p.id);
    btn.addEventListener("click", (e) => {
      // Modified clicks (new tab, copy link) keep the browser's own link behaviour.
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      this.handlers.onOpenPlayer(p, lines);
    });
    li.appendChild(btn);
    return li;
  }
}
