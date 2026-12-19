import { getEuroCupBracket, type EuroBracket, type EuroEighthfinal, type EuroTeamRow } from "../api/backend";
import { getLang, t } from "../i18n/i18n";
import { screenHeader, skeleton, emptyState } from "../ui/ScreenHeader";
import { icon } from "../ui/icons";
import { el, esc } from "../ui/dom";
import { euroTeamName } from "./teamNames";

const POLL_MS = 60_000;

/**
 * EuroCup live bracket: the 16 teams in the playoff places right now, paired as the Eighthfinals
 * would be if the regular season ended this minute. Each team shows its overall EuroCup rank in
 * brackets. Refreshes itself every minute while the screen is open.
 */
export class EuroCupScreen {
  private container: HTMLElement;
  private onBack: () => void;
  private data: EuroBracket | null = null;
  private failed = false;
  private timer: number | null = null;
  private visible = false;

  constructor(container: HTMLElement, onBack: () => void) {
    this.container = container;
    this.onBack = onBack;
    document.addEventListener("visibilitychange", () => {
      if (this.visible && document.visibilityState === "visible") void this.load();
    });
  }

  show() {
    this.visible = true;
    this.container.classList.remove("hidden");
    this.render();
    void this.load();
    this.stopPolling();
    this.timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void this.load();
    }, POLL_MS);
  }

  hide() {
    this.visible = false;
    this.stopPolling();
    this.container.classList.add("hidden");
  }

  private stopPolling() {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  private async load() {
    try {
      const next = await getEuroCupBracket();
      const changed = !this.data || signature(this.data) !== signature(next);
      this.data = next;
      this.failed = false;
      if (!this.visible) return;
      if (changed || !this.container.querySelector(".eurocup")) this.render();
      else this.updateStamp();
    } catch (err) {
      console.warn("Could not load the EuroCup bracket:", err);
      this.failed = true;
      if (this.visible && !this.data) this.render();
    }
  }

  private timeLabel(): string {
    if (!this.data) return "";
    const d = new Date(this.data.updatedAt);
    return d.toLocaleTimeString(getLang() === "en" ? "en-GB" : "he-IL", { hour: "2-digit", minute: "2-digit" });
  }

  private updateStamp() {
    const stamp = this.container.querySelector(".eurocup__stamp");
    if (stamp) stamp.textContent = t("eurocup.updated", { time: this.timeLabel() });
  }

  private render() {
    this.container.innerHTML = "";
    const page = el("div", "screen screen--wide eurocup");
    page.appendChild(screenHeader({ title: t("eurocup.title"), subtitle: t("eurocup.subtitle"), onBack: this.onBack }));

    const data = this.data;
    if (!data) {
      page.appendChild(this.failed ? emptyState(t("eurocup.error"), "error") : skeleton("cards", 4));
      this.container.appendChild(page);
      return;
    }

    page.appendChild(this.statusBar(data));
    page.appendChild(this.eighthfinals(data));
    page.appendChild(this.pathAhead(data));
    page.appendChild(this.groups(data));
    page.appendChild(el("p", "eurocup__note", esc(t("eurocup.overallHint"))));
    this.container.appendChild(page);
  }

  private statusBar(data: EuroBracket): HTMLElement {
    const pct = data.gamesTotal ? Math.round((data.gamesPlayed / data.gamesTotal) * 100) : 0;
    const bar = el(
      "div",
      "eurocup__status",
      `<span class="eurocup__live"><span class="eurocup__pulse" aria-hidden="true"></span>${esc(t("eurocup.live"))}</span>
       <span class="eurocup__stamp">${esc(t("eurocup.updated", { time: this.timeLabel() }))}</span>
       <span class="eurocup__progress" role="img" aria-label="${esc(t("eurocup.progress", { played: data.gamesPlayed, total: data.gamesTotal }))}">
         <span class="eurocup__progress-bar" style="width:${pct}%"></span>
       </span>
       <span class="eurocup__progress-label">${esc(t("eurocup.progress", { played: data.gamesPlayed, total: data.gamesTotal }))}</span>`,
    );
    return bar;
  }

  private eighthfinals(data: EuroBracket): HTMLElement {
    const sec = el("section", "eurocup__section");
    sec.appendChild(el("h2", "eurocup__h", esc(t("eurocup.eighthTitle"))));
    sec.appendChild(el("p", "eurocup__hint", esc(t("eurocup.eighthHint"))));
    const grid = el("div", "eurocup__grid");
    data.eighthfinals.forEach((f) => grid.appendChild(this.seriesCard(f)));
    sec.appendChild(grid);
    return sec;
  }

  private seriesCard(f: EuroEighthfinal): HTMLElement {
    const card = el("article", "ec-series");
    if (f.home?.isOurs || f.away?.isOurs) card.classList.add("is-ours");
    card.appendChild(
      el(
        "div",
        "ec-series__head",
        `<span class="ec-series__id">${esc(t("eurocup.eighth", { id: f.id }))}</span>`,
      ),
    );
    card.appendChild(this.teamRow(f.home, true));
    card.appendChild(el("div", "ec-series__vs", "VS"));
    card.appendChild(this.teamRow(f.away, false));
    return card;
  }

  private teamRow(team: EuroTeamRow | null, home: boolean): HTMLElement {
    if (!team) return el("div", "ec-team ec-team--empty", "—");
    const row = el("div", `ec-team${team.isOurs ? " is-ours" : ""}${home ? " is-home" : ""}`);
    const name = euroTeamName(team.code, team.name);
    row.innerHTML = `${crest(team)}
      <span class="ec-team__main">
        <span class="ec-team__name" dir="auto">${esc(name)} <bdi class="ec-rank num" dir="ltr">(${team.overallRank})</bdi></span>
        <span class="ec-team__meta"><span>${esc(t("eurocup.posInGroup", { n: team.groupPosition, g: team.group }))}</span><bdi dir="ltr">${team.wins}–${team.losses}</bdi></span>
      </span>
      <span class="ec-team__tags">${home ? `<span class="ec-tag ec-tag--home" title="${esc(t("eurocup.home"))}">${icon("home", { size: "sm" })}</span>` : ""}${
        team.status === "clinched" ? `<span class="ec-tag ec-tag--ok">${esc(t("eurocup.clinched"))}</span>` : ""
      }</span>`;
    return row;
  }

  private pathAhead(data: EuroBracket): HTMLElement {
    const sec = el("section", "eurocup__section");
    sec.appendChild(el("h2", "eurocup__h", esc(t("eurocup.path"))));
    const list = el("div", "ec-path");
    const chip = (title: string, sub: string) =>
      list.appendChild(el("div", "ec-path__item", `<span class="ec-path__t">${esc(title)}</span><span class="ec-path__s">${esc(sub)}</span>`));
    data.quarterfinals.forEach((q) => chip(t("eurocup.qf", { id: q.id }), t("eurocup.winnerOf", { a: q.from[0], b: q.from[1] })));
    data.semifinals.forEach((s) => chip(t("eurocup.sf", { id: s.id }), t("eurocup.winnerOfQf", { a: s.from[0], b: s.from[1] })));
    chip(t("eurocup.final"), t("eurocup.winnersOfSf"));
    sec.appendChild(list);
    return sec;
  }

  private groups(data: EuroBracket): HTMLElement {
    const sec = el("section", "eurocup__section");
    sec.appendChild(el("h2", "eurocup__h", esc(t("eurocup.groups"))));
    sec.appendChild(el("p", "eurocup__hint", esc(t("eurocup.cutoff"))));
    const grid = el("div", "eurocup__groups");
    Object.keys(data.groups)
      .sort()
      .forEach((g) => {
        const rows = data.groups[g] ?? [];
        const card = el("div", "ec-group");
        card.appendChild(
          el(
            "div",
            "ec-group__head",
            `<span class="ec-group__t">${esc(t("eurocup.group", { g }))}</span><span class="ec-group__c">${esc(t("eurocup.col.wl"))}</span><span class="ec-group__c">${esc(t("eurocup.col.diff"))}</span>`,
          ),
        );
        rows.forEach((team, i) => {
          const r = el(
            "div",
            `ec-group__row${team.qualified ? " is-in" : ""}${team.isOurs ? " is-ours" : ""}${i + 1 === data.qualifiersPerGroup ? " is-cut" : ""}`,
          );
          const dot = team.status
            ? `<span class="ec-dot ec-dot--${team.status}" title="${esc(t(team.status === "clinched" ? "eurocup.clinched" : "eurocup.eliminated"))}"></span>`
            : "";
          r.innerHTML = `<span class="ec-group__pos num">${team.groupPosition}</span>
            <span class="ec-group__team">${crest(team, "sm")}<span class="ec-group__name" dir="auto">${esc(euroTeamName(team.code, team.name))} <bdi class="ec-rank num" dir="ltr">(${team.overallRank})</bdi></span>${dot}</span>
            <span class="ec-group__c num" dir="ltr">${team.wins}–${team.losses}</span>
            <span class="ec-group__c num" dir="ltr">${team.difference > 0 ? "+" : ""}${team.difference}</span>`;
          card.appendChild(r);
        });
        grid.appendChild(card);
      });
    sec.appendChild(grid);
    return sec;
  }
}

function crest(team: EuroTeamRow, size: "md" | "sm" = "md"): string {
  return team.crest
    ? `<img class="ec-crest ec-crest--${size}" src="${esc(team.crest)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`
    : `<span class="ec-crest ec-crest--${size} ec-crest--blank" aria-hidden="true">${esc(team.code)}</span>`;
}

/** Everything that matters for what is drawn (so an unchanged poll does not re-render). */
function signature(d: EuroBracket): string {
  return JSON.stringify([d.gamesPlayed, d.groups, d.overall.map((r) => [r.code, r.overallRank])]);
}
