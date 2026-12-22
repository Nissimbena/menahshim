import type { EuroBracket, EuroTeamRow } from "../api/backend";
import { getLang, t } from "../i18n/i18n";
import { el, esc } from "../ui/dom";
import {
  DEFAULT_CONFIG,
  prepareGroup,
  runOdds,
  type Match,
  type OddsInput,
  type OddsResult,
  type TeamState,
} from "./oddsEngine";
import { euroFlagUrl, euroTeamName, isTurkishClub } from "./teamNames";

const GROUPS = ["A", "B", "C", "D"];
const STAGES = ["eighth", "qf", "sf", "final"] as const;

/**
 * "Do we meet a Turkish team?" - the remaining group games with a winner picker per game, a live table of the
 * selected group, and the odds of our road through the playoffs recomputed (Monte Carlo) after every pick.
 */
export class EuroCupOdds {
  readonly root = el("div", "odds");
  private data: EuroBracket | null = null;
  private signature = "";
  private locks = new Map<string, string>();
  private group = "A";
  private result: OddsResult | null = null;
  private busy = false;
  private runId = 0;
  private timer: number | null = null;

  private resultsEl = el("section", "odds__section");
  private controlsEl = el("section", "odds__section");
  private tableEl = el("section", "odds__section");
  private matchesEl = el("section", "odds__section");

  setData(data: EuroBracket) {
    const sig = JSON.stringify([getLang(), data.gamesPlayed, data.remaining]);
    if (sig === this.signature) return;
    const first = this.data === null;
    this.signature = sig;
    this.data = data;

    // A pick only makes sense while its game is still ahead.
    const open = new Set(GROUPS.flatMap((g) => (data.remaining?.[g] ?? []).map((m) => m.id)));
    for (const id of [...this.locks.keys()]) if (!open.has(id)) this.locks.delete(id);
    if (first) this.group = this.ours()?.group ?? "A";

    this.root.replaceChildren(
      el("p", "eurocup__hint", esc(t("odds.intro"))),
      this.resultsEl,
      this.controlsEl,
      this.tableEl,
      this.matchesEl,
      el("p", "eurocup__note", esc(t("odds.method"))),
    );
    this.renderAll();
    this.recompute(0);
  }

  // ------------------------------------------------------------------ data helpers

  private rows(letter: string): EuroTeamRow[] {
    return this.data?.groups?.[letter] ?? [];
  }

  private team(code: string): EuroTeamRow | undefined {
    for (const g of GROUPS) {
      const row = this.rows(g).find((r) => r.code === code);
      if (row) return row;
    }
    return undefined;
  }

  private ours(): EuroTeamRow | undefined {
    for (const g of GROUPS) {
      const row = this.rows(g).find((r) => r.isOurs);
      if (row) return row;
    }
    return undefined;
  }

  private groupInput(letter: string) {
    const teams: TeamState[] = this.rows(letter).map((r) => ({
      id: r.code,
      currentRank: r.groupPosition,
      wins: r.wins,
      losses: r.losses,
      pointDiff: r.difference,
    }));
    const matches: Match[] = (this.data?.remaining?.[letter] ?? []).map((m) => ({
      matchId: m.id,
      round: m.round,
      homeTeamId: m.home,
      awayTeamId: m.away,
      lockedWinnerId: this.locks.get(m.id) ?? null,
    }));
    return { letter, teams, matches };
  }

  // ------------------------------------------------------------------ simulation

  private recompute(delay = 150) {
    if (!this.data) return;
    const our = this.ours();
    if (!our) return;
    if (this.timer !== null) window.clearTimeout(this.timer);
    const id = ++this.runId;
    this.busy = true;
    this.renderResults();
    this.renderTable();
    this.timer = window.setTimeout(() => {
      const input: OddsInput = {
        groups: GROUPS.map((g) => this.groupInput(g)),
        ourId: our.code,
        turkishIds: GROUPS.flatMap((g) => this.rows(g)).filter((r) => isTurkishClub(r.code)).map((r) => r.code),
      };
      void runOdds(input, DEFAULT_CONFIG, { chunk: 5_000, cancelled: () => id !== this.runId })
        .then((res) => {
          if (!res || id !== this.runId) return;
          this.result = res;
          this.busy = false;
          this.renderResults();
          this.renderTable();
        })
        .catch((err) => console.warn("Odds simulation failed:", err));
    }, delay);
  }

  // ------------------------------------------------------------------ rendering

  private renderAll() {
    this.renderResults();
    this.renderControls();
    this.renderTable();
    this.renderMatches();
  }

  private renderResults() {
    const sec = this.resultsEl;
    sec.className = `odds__section${this.busy ? " is-busy" : ""}`;
    const res = this.result;
    if (!res) {
      sec.innerHTML = `<div class="card odds-hero"><p class="odds-hero__label">${esc(t("odds.hero.label"))}</p><p class="odds-hero__big num">…</p></div>`;
      return;
    }
    const turkish = GROUPS.flatMap((g) => this.rows(g)).filter((r) => isTurkishClub(r.code));
    const hero = el(
      "div",
      "card odds-hero",
      `<h2 class="odds-hero__title">${esc(t("odds.title"))}</h2>
       <p class="odds-hero__label">${esc(t("odds.hero.label"))}</p>
       <p class="odds-hero__big num" dir="ltr">${fmtPct(res.ours.anyTurkish)}</p>
       <div class="odds-chips">
         <span class="odds-chip"><span>${esc(t("odds.chip.qualify"))}</span><b class="num" dir="ltr">${fmtPct(res.ours.qualify)}</b></span>
         <span class="odds-chip"><span>${esc(t("odds.chip.champion"))}</span><b class="num" dir="ltr">${fmtPct(res.ours.champion)}</b></span>
       </div>
       <p class="odds-hero__note">${esc(t("odds.turkish", { teams: turkish.map((r) => euroTeamName(r.code, r.name)).join(", ") }))}</p>`,
    );

    const table = el("div", "odds-stages");
    table.appendChild(
      el(
        "div",
        "odds-stages__row odds-stages__row--head",
        `<span>${esc(t("odds.col.stage"))}</span><span>${esc(t("odds.col.reach"))}</span><span>${esc(t("odds.col.face"))}</span>`,
      ),
    );
    STAGES.forEach((stage, i) => {
      const r = res.ours.rounds[i];
      const byTeam = Object.entries(r.faceTurkishByTeam)
        .sort((a, b) => b[1] - a[1])
        .map(([code, p]) => {
          const row = this.team(code);
          const flag = euroFlagUrl(code, 40);
          return `<span class="odds-tr">${flag ? `<img class="ec-flag" src="${esc(flag)}" alt="" width="20" height="15" />` : ""}${esc(
            euroTeamName(code, row?.name ?? code),
          )} <b class="num" dir="ltr">${fmtPct(p)}</b></span>`;
        })
        .join("");
      table.appendChild(
        el(
          "div",
          "odds-stages__row",
          `<span class="odds-stages__stage">${esc(t(`eurocup.round.${stage}`))}</span>
           <span class="num" dir="ltr">${fmtPct(r.reach)}</span>
           <span class="odds-stages__face"><b class="num" dir="ltr">${fmtPct(r.faceTurkish)}</b>${byTeam ? `<span class="odds-stages__teams">${byTeam}</span>` : ""}</span>`,
        ),
      );
    });
    const status = el("p", "odds__status", this.busy ? esc(t("odds.calculating")) : "");
    sec.replaceChildren(hero, table, status);
  }

  private renderControls() {
    const sec = this.controlsEl;
    sec.innerHTML = "";
    const seg = el("div", "segmented odds__tabs");
    seg.setAttribute("role", "group");
    GROUPS.forEach((g) => {
      const mine = this.rows(g).some((r) => r.isOurs);
      const b = el("button", "segmented__btn");
      b.type = "button";
      b.textContent = `${t("odds.group", { g })}${mine ? " ★" : ""}`;
      b.setAttribute("aria-pressed", String(this.group === g));
      b.addEventListener("click", () => {
        if (this.group === g) return;
        this.group = g;
        this.renderControls();
        this.renderTable();
        this.renderMatches();
      });
      seg.appendChild(b);
    });
    sec.appendChild(seg);

    const row = el("div", "odds__tools");
    row.appendChild(el("span", "odds__picked", esc(t("odds.picked", { n: this.locks.size }))));
    const reset = el("button", "btn btn--secondary btn--sm", esc(t("odds.reset")));
    reset.type = "button";
    reset.disabled = this.locks.size === 0;
    reset.addEventListener("click", () => {
      this.locks.clear();
      this.renderControls();
      this.renderTable();
      this.renderMatches();
      this.recompute();
    });
    row.appendChild(reset);
    sec.appendChild(row);
  }

  private renderTable() {
    const sec = this.tableEl;
    sec.className = `odds__section${this.busy ? " is-busy" : ""}`;
    const letter = this.group;
    const input = this.groupInput(letter);
    const prepared = prepareGroup(input.teams, input.matches);
    const probs = this.result?.groups[letter]?.probabilities;

    const heads = Array.from({ length: prepared.ids.length }, (_, i) => `<th class="odds-table__n num">${i + 1}</th>`).join("");
    const body = prepared.order
      .map((idx, pos) => {
        const code = prepared.ids[idx];
        const row = this.team(code);
        const p = probs?.[code];
        const top4 = p ? p.slice(0, 4).reduce((a, b) => a + b, 0) : null;
        const flag = euroFlagUrl(code, 40);
        const cells = (p ?? prepared.ids.map(() => null))
          .map((v) => (v === null ? `<td></td>` : `<td class="odds-table__heat num" style="--p:${v.toFixed(3)}" dir="ltr">${cellPct(v)}</td>`))
          .join("");
        return `<tr class="${row?.isOurs ? "is-ours" : ""}${pos === 3 ? " is-cut" : ""}">
          <td class="num">${pos + 1}</td>
          <td class="odds-table__team"><span class="odds-team">${row?.crest ? `<img class="ec-crest ec-crest--sm" src="${esc(row.crest)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : ""}<span class="odds-team__name" dir="auto">${esc(
            euroTeamName(code, row?.name ?? code),
          )}</span>${flag ? `<img class="ec-flag" src="${esc(flag)}" alt="" width="20" height="15" />` : ""}</span></td>
          <td class="num" dir="ltr">${prepared.wins[idx]}–${prepared.losses[idx]}</td>
          <td class="odds-table__top num" dir="ltr">${top4 === null ? "" : fmtPct(top4)}</td>
          ${cells}
        </tr>`;
      })
      .join("");

    sec.innerHTML = `<h2 class="eurocup__h">${esc(t("odds.tableTitle", { g: letter }))}</h2>
      <div class="odds-scroll" tabindex="0"><table class="odds-table">
        <thead><tr><th class="odds-table__n">#</th><th class="odds-table__teamh"></th><th>${esc(t("eurocup.col.wl"))}</th><th>${esc(t("odds.col.top4"))}</th>${heads}</tr></thead>
        <tbody>${body}</tbody></table></div>`;
  }

  private renderMatches() {
    const sec = this.matchesEl;
    const letter = this.group;
    const matches = this.data?.remaining?.[letter] ?? [];
    sec.innerHTML = `<h2 class="eurocup__h">${esc(t("odds.matches", { g: letter }))}</h2><p class="eurocup__hint">${esc(t("odds.pickHint"))}</p>`;
    if (matches.length === 0) {
      sec.appendChild(el("p", "eurocup__note", esc(t("odds.noMatches"))));
      return;
    }

    const rounds = [...new Set(matches.map((m) => m.round))].sort((a, b) => a - b);
    rounds.forEach((round) => {
      const inRound = matches.filter((m) => m.round === round);
      const card = el("div", "card odds-round");
      card.appendChild(el("h3", "odds-round__h", esc(t("odds.round", { n: round }))));
      inRound.forEach((m) => {
        const locked = this.locks.get(m.id) ?? null;
        const mine = m.home === this.ours()?.code || m.away === this.ours()?.code;
        const row = el("div", `odds-match${mine ? " is-ours" : ""}`);
        const side = (code: string) => {
          const r = this.team(code);
          const flag = euroFlagUrl(code, 40);
          const name = euroTeamName(code, r?.name ?? code);
          const b = el(
            "button",
            `odds-pick${locked === code ? " is-picked" : ""}${locked && locked !== code ? " is-lost" : ""}`,
            `${r?.crest ? `<img class="ec-crest ec-crest--sm" src="${esc(r.crest)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : ""}<span class="odds-pick__name" dir="auto">${esc(name)}</span>${
              flag ? `<img class="ec-flag" src="${esc(flag)}" alt="" width="20" height="15" />` : ""
            }`,
          );
          b.type = "button";
          b.setAttribute("aria-pressed", String(locked === code));
          b.setAttribute("aria-label", t("odds.pickWin", { team: name }));
          b.addEventListener("click", () => {
            if (this.locks.get(m.id) === code) this.locks.delete(m.id);
            else this.locks.set(m.id, code);
            this.renderControls();
            this.renderTable();
            this.renderMatches();
            this.recompute();
          });
          return b;
        };
        row.appendChild(side(m.home));
        row.appendChild(el("span", "odds-match__when", esc(whenLabel(m.utcDate))));
        row.appendChild(side(m.away));
        card.appendChild(row);
      });
      sec.appendChild(card);
    });
  }
}

function whenLabel(utc: string | null): string {
  if (!utc) return "";
  return new Date(utc).toLocaleString(getLang() === "en" ? "en-GB" : "he-IL", {
    weekday: "short",
    day: "numeric",
    month: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jerusalem",
  });
}

/** Headline percentages: whole numbers, one decimal below 10%. */
function fmtPct(p: number): string {
  const v = p * 100;
  if (v === 0) return "0%";
  if (v < 0.1) return "<0.1%";
  if (v < 10) return `${v.toFixed(1)}%`;
  return `${Math.round(v)}%`;
}

/** Compact cell in the rank matrix. */
function cellPct(p: number): string {
  const v = p * 100;
  if (v === 0) return "";
  if (v < 0.5) return "<1";
  return String(Math.round(v));
}
