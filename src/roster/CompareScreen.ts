import type { Player } from "../prediction/types";
import { getPlayerGames, type PlayerGameLine } from "../api/backend";
import { t, tDynamic } from "../i18n/i18n";
import { screenHeader, skeleton } from "../ui/ScreenHeader";
import { el, esc } from "../ui/dom";
import { playerMedia, playerNameHTML } from "../prediction/recap";
import { averages, fmt, inKind, KINDS, loadPlayerGames, METRICS, type Avg, type Kind } from "./stats";

/** Head to head: two players, the same filters, every number side by side. */
export class CompareScreen {
  private container: HTMLElement;
  private players: Player[];
  private onBack: () => void;
  private lines: PlayerGameLine[] | null = null;
  private failed = false;
  private aId: string | null = null;
  private bId: string | null = null;
  private kind: Kind = "all";

  constructor(container: HTMLElement, players: Player[], onBack: () => void) {
    this.container = container;
    this.players = players;
    this.onBack = onBack;
  }

  /** `first` / `second` pre-fill the slots (coming from a player's page or a shared link). */
  show(first?: Player, second?: Player) {
    if (first) {
      this.aId = first.id;
      if (this.bId === first.id) this.bId = null;
    }
    if (second && second.id !== this.aId) this.bId = second.id;
    this.container.classList.remove("hidden");
    this.render();
    if (this.lines) return;
    loadPlayerGames(getPlayerGames)
      .then((lines) => {
        this.lines = lines;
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

  private player(id: string | null): Player | undefined {
    return id ? this.players.find((p) => p.id === id) : undefined;
  }

  private linesOf(id: string): PlayerGameLine[] {
    return (this.lines ?? []).filter((l) => l.playerId === id && inKind(l, this.kind));
  }

  private render() {
    this.container.innerHTML = "";
    const page = el("div", "screen screen--wide compare");
    page.appendChild(screenHeader({ title: t("roster.compareTitle"), subtitle: t("roster.compareSub"), onBack: this.onBack }));

    const slots = el("div", "cmp-slots");
    slots.appendChild(this.slot("a"));
    slots.appendChild(el("span", "cmp-vs num--display", "VS"));
    slots.appendChild(this.slot("b"));
    page.appendChild(slots);

    if (!this.lines && !this.failed) {
      page.appendChild(skeleton("cards", 2));
    } else if (this.failed) {
      page.appendChild(el("p", "game-page__none", esc(t("roster.statsError"))));
    } else {
      page.appendChild(this.kindSwitch());
      const a = this.player(this.aId);
      const b = this.player(this.bId);
      if (!a || !b) {
        page.appendChild(el("p", "game-page__none", esc(t("roster.comparePick"))));
      } else {
        const avgA = averages(this.linesOf(a.id));
        const avgB = averages(this.linesOf(b.id));
        if (!avgA || !avgB) page.appendChild(el("p", "game-page__none", esc(t("roster.compareNoData"))));
        else {
          page.appendChild(this.verdict(a, b, avgA, avgB));
          page.appendChild(this.metricRows(avgA, avgB));
          page.appendChild(this.trend(a, b));
        }
      }
    }
    this.container.appendChild(page);
  }

  private slot(which: "a" | "b"): HTMLElement {
    const id = which === "a" ? this.aId : this.bId;
    const other = which === "a" ? this.bId : this.aId;
    const p = this.player(id);
    const card = el("div", `cmp-slot cmp-slot--${which}`);
    card.innerHTML = `<div class="cmp-slot__media">${p ? playerMedia(p, "lg") : `<span class="cmp-slot__empty">?</span>`}</div>
      <div class="cmp-slot__name">${p ? playerNameHTML(p) : `<span class="pname"><span class="pname__last">${esc(t("roster.pickPlayer"))}</span></span>`}</div>`;
    const select = document.createElement("select");
    select.className = "cmp-slot__select";
    select.setAttribute("aria-label", t(which === "a" ? "roster.firstPlayer" : "roster.secondPlayer"));
    select.appendChild(new Option(t("roster.pickPlayer"), ""));
    this.players
      .slice()
      .sort((x, y) => x.jerseyNumber - y.jerseyNumber)
      .forEach((pl) => {
        const o = new Option(`#${pl.jerseyNumber} ${tDynamic(pl.name)}`, pl.id);
        o.disabled = pl.id === other;
        o.selected = pl.id === id;
        select.appendChild(o);
      });
    select.addEventListener("change", () => {
      if (which === "a") this.aId = select.value || null;
      else this.bId = select.value || null;
      this.render();
    });
    card.appendChild(select);
    return card;
  }

  private kindSwitch(): HTMLElement {
    const sw = el("div", "segmented player-page__kinds");
    sw.setAttribute("role", "group");
    sw.setAttribute("aria-label", t("roster.competition"));
    KINDS.forEach((k) => {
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

  /** Winner of one metric: 1 = A, -1 = B, 0 = level. */
  private winner(key: keyof Avg, a: Avg, b: Avg, lowerIsBetter?: boolean): number {
    const x = a[key] as number | null;
    const y = b[key] as number | null;
    if (x == null || y == null || x === y) return 0;
    return (x > y) !== !!lowerIsBetter ? 1 : -1;
  }

  private verdict(a: Player, b: Player, avgA: Avg, avgB: Avg): HTMLElement {
    let winsA = 0;
    let winsB = 0;
    METRICS.forEach((m) => {
      const w = this.winner(m.key, avgA, avgB, m.lowerIsBetter);
      if (w > 0) winsA++;
      else if (w < 0) winsB++;
    });
    return el(
      "div",
      "cmp-verdict",
      `<span class="cmp-verdict__side cmp-verdict__side--a${winsA > winsB ? " is-lead" : ""}"><span class="num--display">${winsA}</span><span dir="auto">${esc(tDynamic(a.name).split(" ").slice(-1)[0])}</span></span>
       <span class="cmp-verdict__mid">${esc(t("roster.categoriesWon"))}<br /><small>${esc(t("roster.gamesCompare", { a: avgA.games, b: avgB.games }))}</small></span>
       <span class="cmp-verdict__side cmp-verdict__side--b${winsB > winsA ? " is-lead" : ""}"><span class="num--display">${winsB}</span><span dir="auto">${esc(tDynamic(b.name).split(" ").slice(-1)[0])}</span></span>`,
    );
  }

  private metricRows(a: Avg, b: Avg): HTMLElement {
    const card = el("div", "fb-card fb-compare cmp-metrics");
    const list = el("ul", "fb-compare__list");
    METRICS.forEach((m) => {
      const x = a[m.key] as number | null;
      const y = b[m.key] as number | null;
      if (x == null && y == null) return;
      const max = Math.max(Math.abs(x ?? 0), Math.abs(y ?? 0), 0.0001);
      const w = this.winner(m.key, a, b, m.lowerIsBetter);
      const show = (v: number | null) => (v == null ? "–" : `<bdi>${m.key === "plusMinus" && v > 0 ? "+" : ""}${fmt(v, m.digits, !!m.percent)}</bdi>`);
      list.appendChild(
        el(
          "li",
          "fb-row",
          `<span class="fb-row__v${w === 1 ? " is-better" : ""}">${show(x)}</span>
           <span class="fb-row__mid">
             <span class="fb-row__label">${esc(t(m.labelKey))}</span>
             <span class="fb-row__bars" aria-hidden="true">
               <span class="fb-bar fb-bar--ours" style="--w:${Math.round((Math.abs(x ?? 0) / max) * 100)}%"></span>
               <span class="fb-bar" style="--w:${Math.round((Math.abs(y ?? 0) / max) * 100)}%"></span>
             </span>
           </span>
           <span class="fb-row__v${w === -1 ? " is-better" : ""}">${show(y)}</span>`,
        ),
      );
    });
    card.appendChild(list);
    return card;
  }

  /** Points per game over the season: both players on one line chart, gaps where he did not play. */
  private trend(a: Player, b: Player): HTMLElement {
    const wrap = el("section", "cmp-trend");
    wrap.innerHTML = `<h3 class="team-stats__sub">${esc(t("roster.pointsTrend"))}</h3>`;
    const la = this.linesOf(a.id);
    const lb = this.linesOf(b.id);
    const games = Array.from(new Map([...la, ...lb].map((l) => [l.gameId, l.date])).entries());
    const dateKey = (d: string) => d.split("/").reverse().join("");
    games.sort((x, y) => dateKey(x[1]).localeCompare(dateKey(y[1])));
    const maxPts = Math.max(10, ...la.map((l) => l.pts), ...lb.map((l) => l.pts));
    const W = 320;
    const H = 130;
    const pad = 16;
    const xAt = (i: number) => (games.length <= 1 ? W / 2 : pad + (i * (W - pad * 2)) / (games.length - 1));
    const yAt = (v: number) => H - pad - (v / maxPts) * (H - pad * 2);
    const series = (lines: PlayerGameLine[], cls: string) => {
      const byGame = new Map(lines.filter((l) => l.seconds > 0).map((l) => [l.gameId, l]));
      const pts = games.map(([id], i) => (byGame.has(id) ? { x: xAt(i), y: yAt(byGame.get(id)!.pts), v: byGame.get(id)!.pts } : null));
      let path = "";
      let pen = false;
      pts.forEach((p) => {
        if (!p) {
          pen = false;
          return;
        }
        path += `${pen ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)} `;
        pen = true;
      });
      const dots = pts.filter(Boolean).map((p) => `<circle class="cmp-dot ${cls}" cx="${p!.x.toFixed(1)}" cy="${p!.y.toFixed(1)}" r="3.5"><title>${p!.v}</title></circle>`).join("");
      return `<path class="cmp-line ${cls}" d="${path.trim()}" fill="none" />${dots}`;
    };
    const grid = [0.25, 0.5, 0.75, 1].map((f) => `<line class="cmp-grid" x1="${pad}" x2="${W - pad}" y1="${yAt(maxPts * f).toFixed(1)}" y2="${yAt(maxPts * f).toFixed(1)}" />`).join("");
    wrap.insertAdjacentHTML(
      "beforeend",
      `<div class="fb-card cmp-trend__card">
        <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t("roster.pointsTrend"))}" preserveAspectRatio="none">${grid}${series(la, "is-a")}${series(lb, "is-b")}</svg>
        <ul class="cmp-legend"><li class="is-a">${esc(tDynamic(a.name))}</li><li class="is-b">${esc(tDynamic(b.name))}</li></ul>
      </div>`,
    );
    return wrap;
  }
}
