import { getEuroCupBracket, type EuroBracket, type EuroEighthfinal, type EuroTeamRow } from "../api/backend";
import { getLang, t } from "../i18n/i18n";
import { screenHeader, skeleton, emptyState } from "../ui/ScreenHeader";
import { icon } from "../ui/icons";
import { el, esc } from "../ui/dom";
import { euroFlagUrl, euroTeamName } from "./teamNames";
import { EuroCupOdds } from "./EuroCupOdds";

const POLL_MS = 5 * 60_000;

type Round = "eighth" | "qf" | "sf" | "final";

interface Slot {
  id: string;
  /** Series that feed this one (empty for the Eighthfinals). */
  from: string[];
  home: EuroTeamRow | null;
  away: EuroTeamRow | null;
}

/**
 * EuroCup live bracket: the 16 teams in the playoff places right now, laid out as a real
 * Eighthfinals -> Final tree, with each team's overall EuroCup rank in brackets.
 * Refreshes itself every minute while the screen is open.
 */
export class EuroCupScreen {
  private container: HTMLElement;
  private onBack: () => void;
  private data: EuroBracket | null = null;
  private failed = false;
  private timer: number | null = null;
  private visible = false;
  private view: "bracket" | "odds" = "bracket";
  private odds = new EuroCupOdds();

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
    // Keep the bracket's own scroll position across the minute-by-minute refresh.
    const scroller = this.container.querySelector<HTMLElement>(".bkt-scroll");
    const keep = scroller ? { left: scroller.scrollLeft, top: scroller.scrollTop } : null;
    const pageY = window.scrollY;

    this.container.innerHTML = "";
    const page = el("div", "screen screen--wide eurocup");
    page.appendChild(screenHeader({ title: t("eurocup.title"), subtitle: t("eurocup.subtitle"), onBack: this.onBack }));

    const data = this.data;
    if (!data) {
      page.appendChild(this.failed ? emptyState(t("eurocup.error"), "error") : skeleton("cards", 4));
      this.container.appendChild(page);
      return;
    }

    page.appendChild(this.viewTabs());
    page.appendChild(this.statusBar(data));
    if (this.view === "odds") {
      this.odds.setData(data);
      page.appendChild(this.odds.root);
    } else {
      page.appendChild(this.bracket(data));
      page.appendChild(this.groups(data));
      page.appendChild(el("p", "eurocup__note", esc(t("eurocup.overallHint"))));
    }
    this.container.appendChild(page);

    const next = this.container.querySelector<HTMLElement>(".bkt-scroll");
    if (next && keep) {
      next.scrollLeft = keep.left;
      next.scrollTop = keep.top;
    }
    if (pageY) window.scrollTo({ top: pageY });
  }

  /** Opens the screen on the odds calculator (deep link ?page=eurocup&view=odds). */
  setView(view: "bracket" | "odds") {
    this.view = view;
  }

  private viewTabs(): HTMLElement {
    const seg = el("div", "segmented eurocup__tabs");
    seg.setAttribute("role", "group");
    ([
      ["bracket", t("eurocup.tab.bracket")],
      ["odds", t("eurocup.tab.odds")],
    ] as const).forEach(([view, label]) => {
      const b = el("button", "segmented__btn");
      b.type = "button";
      b.textContent = label;
      b.setAttribute("aria-pressed", String(this.view === view));
      b.addEventListener("click", () => {
        if (this.view === view) return;
        this.view = view;
        this.render();
      });
      seg.appendChild(b);
    });
    return seg;
  }

  private statusBar(data: EuroBracket): HTMLElement {
    const pct = data.gamesTotal ? Math.round((data.gamesPlayed / data.gamesTotal) * 100) : 0;
    const progress = esc(t("eurocup.progress", { played: data.gamesPlayed, total: data.gamesTotal }));
    return el(
      "div",
      "eurocup__status",
      `<span class="eurocup__live"><span class="eurocup__pulse" aria-hidden="true"></span>${esc(t("eurocup.live"))}</span>
       <span class="eurocup__stamp">${esc(t("eurocup.updated", { time: this.timeLabel() }))}</span>
       <span class="eurocup__progress" role="img" aria-label="${progress}">
         <span class="eurocup__progress-bar" style="width:${pct}%"></span>
       </span>
       <span class="eurocup__progress-label">${progress}</span>`,
    );
  }

  private bracket(data: EuroBracket): HTMLElement {
    const sec = el("section", "eurocup__section");
    sec.appendChild(el("h2", "eurocup__h", esc(t("eurocup.eighthTitle"))));
    sec.appendChild(el("p", "eurocup__hint", esc(t("eurocup.eighthHint"))));

    const rounds: { key: Round; slots: Slot[] }[] = [
      { key: "eighth", slots: data.eighthfinals.map((f: EuroEighthfinal) => ({ id: f.id, from: [], home: f.home, away: f.away })) },
      { key: "qf", slots: data.quarterfinals.map((q) => ({ id: q.id, from: q.from, home: null, away: null })) },
      { key: "sf", slots: data.semifinals.map((s) => ({ id: s.id, from: s.from, home: null, away: null })) },
      { key: "final", slots: [{ id: "F", from: data.semifinals.map((s) => s.id), home: null, away: null }] },
    ];

    const scroller = el("div", "bkt-scroll");
    scroller.tabIndex = 0;
    scroller.setAttribute("role", "region");
    scroller.setAttribute("aria-label", t("eurocup.eighthTitle"));
    const tree = el("div", "bkt");
    const rtl = document.documentElement.dir === "rtl";

    rounds.forEach((round, ri) => {
      const col = el("div", `bkt-col bkt-col--${round.key}`);
      col.appendChild(
        el(
          "div",
          "bkt-col__head",
          `<span class="bkt-col__t">${esc(t(`eurocup.round.${round.key}`))}</span><span class="bkt-col__d">${esc(t(`eurocup.dates.${round.key}`))}</span>`,
        ),
      );
      const body = el("div", "bkt-col__body");
      round.slots.forEach((slot, i) => {
        const cell = el("div", `bkt-slot${ri < rounds.length - 1 ? (i % 2 === 0 ? " bkt-slot--top" : " bkt-slot--bottom") : ""}${ri > 0 ? " bkt-slot--in" : ""}`);
        cell.appendChild(this.seriesCard(round.key, slot, rtl));
        if (ri < rounds.length - 1) cell.append(el("span", "bkt-out"), el("span", "bkt-join"));
        if (ri > 0) cell.appendChild(el("span", "bkt-in"));
        body.appendChild(cell);
      });
      col.appendChild(body);
      tree.appendChild(col);
    });

    scroller.appendChild(tree);
    sec.appendChild(scroller);
    return sec;
  }

  private seriesCard(round: Round, slot: Slot, rtl: boolean): HTMLElement {
    const card = el("article", `bkt-card${rtl ? " bkt-card--rtl" : ""}`);
    const ours = slot.home?.isOurs || slot.away?.isOurs;
    if (ours) card.classList.add("is-ours");

    const title =
      round === "eighth" ? t("eurocup.eighth", { id: slot.id }) : round === "qf" ? t("eurocup.qf", { id: slot.id }) : round === "sf" ? t("eurocup.sf", { id: slot.id }) : t("eurocup.final");
    card.appendChild(el("div", "bkt-card__head", esc(title)));

    if (round === "eighth") {
      card.appendChild(this.teamRow(slot.home, true));
      card.appendChild(this.teamRow(slot.away, false));
    } else {
      const feeder: Round = round === "qf" ? "eighth" : round === "sf" ? "qf" : "sf";
      slot.from.forEach((id) => card.appendChild(el("div", "bkt-team bkt-team--tbd", esc(t(`eurocup.tbd.${feeder}`, { id })))));
    }
    return card;
  }

  private teamRow(team: EuroTeamRow | null, home: boolean): HTMLElement {
    if (!team) return el("div", "bkt-team bkt-team--tbd", "—");
    const row = el("div", `bkt-team${team.isOurs ? " is-ours" : ""}`);
    const flag = euroFlagUrl(team.code, 40);
    const dot = team.status === "clinched" ? `<span class="ec-dot ec-dot--clinched" title="${esc(t("eurocup.clinched"))}"></span>` : "";
    row.innerHTML = `${crest(team)}
      <span class="bkt-team__main">
        <span class="bkt-team__name" dir="auto">${esc(euroTeamName(team.code, team.name))} <bdi class="ec-rank num" dir="ltr">(${team.overallRank})</bdi>${dot}</span>
        <span class="bkt-team__meta">${home ? `<span class="bkt-home" title="${esc(t("eurocup.home"))}">${icon("home", { size: "sm" })}</span>` : ""}<span>${esc(t("eurocup.posInGroup", { n: team.groupPosition, g: team.group }))}</span><bdi dir="ltr">${team.wins}–${team.losses}</bdi></span>
      </span>
      ${flag ? `<img class="ec-flag" src="${esc(flag)}" alt="" width="20" height="15" loading="lazy" decoding="async" />` : ""}`;
    return row;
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
          const flag = euroFlagUrl(team.code, 40);
          r.innerHTML = `<span class="ec-group__pos num">${team.groupPosition}</span>
            <span class="ec-group__team">${crest(team, "sm")}<span class="ec-group__name" dir="auto">${esc(euroTeamName(team.code, team.name))} <bdi class="ec-rank num" dir="ltr">(${team.overallRank})</bdi></span>${dot}${flag ? `<img class="ec-flag" src="${esc(flag)}" alt="" width="20" height="15" loading="lazy" decoding="async" />` : ""}</span>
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
