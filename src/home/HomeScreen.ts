import {
  type ScheduleGame,
  PRIZE_GAME_IDS,
  PRIZE_LINK_URLS,
} from "../schedule/schedule";
import { TEAMS, teamName } from "../schedule/teams";
import { upcomingStages, type PlayoffStage } from "../schedule/stages";
import { holidaysBetween } from "../schedule/holidays";
import type { MyPrediction, LeagueInfo, LeaderboardRow } from "../api/backend";
import {
  trackLinkEvent,
  getChallengeEligibility,
  getLeaderboard,
  type ChallengeEligibility,
} from "../api/backend";
import {
  getActiveGameId,
  isScoreLocked,
  gameDateTime,
  SCORE_LOCK_MS,
} from "../prediction/lock";
import { auth, onAuthChange, type User } from "../firebase/firebase";
import { isRunningStandalone } from "../pwa/InstallPrompt";
import { t, tDynamic, getLang, setLang } from "../i18n/i18n";
import { CHALLENGE_FEATURE_ENABLED, KSP_AFFILIATE_URL, WHATSAPP_GROUP_URL } from "../config/GameConfig";
import { track } from "../analytics";
import { icon } from "../ui/icons";
import { el, esc, shortDate, ltr, opponentOf } from "../ui/dom";
import { rankList } from "../ui/RankList";
import { logoSVG } from "../brand/Logo";
import { photoLayer } from "../ui/photos";
import { attachHeroVideo } from "./heroVideo";
import { clipsForGame } from "../config/videos";
import { isSponsoredGame, sponsorStrip } from "../sponsor/sponsor";
import { gameUrl, shareGameButton } from "../ui/gameLink";

export interface HomeActions {
  onEnterGame: (game: ScheduleGame) => void;
  onOpenLeaderboard: () => void;
  onOpenLeagues: () => void;
  onInstallClick: () => void;
  onOpenPrivacy: () => void;
  onOpenAbout: () => void;
  onChallengeGame: (game: ScheduleGame) => void;
  onSignIn: () => void;
}

/** Splits the time left until a game locks into day/hour/minute parts. */
function countdownParts(msRemaining: number): { d: string; h: string; m: string } | null {
  if (msRemaining <= 0) return null;
  const totalMinutes = Math.floor(msRemaining / 60000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    d: pad(Math.floor(totalMinutes / 1440)),
    h: pad(Math.floor((totalMinutes % 1440) / 60)),
    m: pad(totalMinutes % 60),
  };
}

function readScheduleView(): "list" | "calendar" {
  try {
    return localStorage.getItem("scheduleView") === "calendar" ? "calendar" : "list";
  } catch {
    return "list";
  }
}

/** "DD/MM/YYYY" -> local Date at midnight. */
function parseGameDate(ddmmyyyy: string): Date {
  const [d, m, y] = ddmmyyyy.split("/").map(Number);
  return new Date(y, m - 1, d);
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

type ScheduleEntry = { game: ScheduleGame } | { stage: PlayoffStage };

/** How long a cached leaderboard snapshot stays fresh on the home screen. */
const LEADERBOARD_TTL_MS = 60 * 1000;

/**
 * Home: the next game as a hero with one clear action, a personal strip,
 * the season schedule as compact rows, a
 * leaderboard preview and a quiet footer.
 *
 * Mobile is a single column in that order; from 1024px the personal strip
 * and leaderboard preview move into a 340px sidebar.
 */
export class HomeScreen {
  private container: HTMLElement;
  private games: ScheduleGame[];
  private actions: HomeActions;
  private currentUser: User | null = auth.currentUser;
  private authError: string | null = null;
  private myPredictions = new Map<string, MyPrediction>();
  private myTotalScore = 0;
  private myLeagues: LeagueInfo[] = [];
  private activeTab: "upcoming" | "finished" = "upcoming";
  private scheduleView: "list" | "calendar" = readScheduleView();
  /** First day of the month the calendar shows; null = the next game's month. */
  private calendarMonth: Date | null = null;
  private showAllGames = false;
  private challengeEligibility: ChallengeEligibility | null = null;
  private challengeEligibilityGameId: string | null = null;
  private leaderboard: LeaderboardRow[] | null = null;
  private leaderboardError = false;
  private leaderboardFetchedAt = 0;

  constructor(container: HTMLElement, games: ScheduleGame[], actions: HomeActions) {
    this.container = container;
    this.games = games;
    this.actions = actions;

    onAuthChange((user) => {
      this.currentUser = user;
      this.refreshChallengeEligibility();
      if (this.isVisible()) this.render();
    });

    window.addEventListener("langchange", () => {
      if (this.isVisible()) this.render();
    });

    setInterval(() => this.updateCountdowns(), 1000);
  }

  private isVisible() {
    return !this.container.classList.contains("hidden");
  }

  /** Ticks the hero countdown without a full re-render. */
  private updateCountdowns() {
    if (!this.isVisible()) return;
    this.container
      .querySelectorAll<HTMLElement>(".countdown[data-lock-at]")
      .forEach((box) => {
        const parts = countdownParts(Number(box.dataset.lockAt) - Date.now());
        if (!parts) {
          if (!box.classList.contains("is-locked")) {
            box.classList.add("is-locked");
            box.innerHTML = `${icon("lock")}<span>${t("common.countdown.locked")}</span>`;
          }
          return;
        }
        (["d", "h", "m"] as const).forEach((k) => {
          const cell = box.querySelector<HTMLElement>(`[data-part="${k}"]`);
          if (cell && cell.textContent !== parts[k]) cell.textContent = parts[k];
        });
      });
  }

  /** Refetches whether the signed-in user already has an open challenge for the current active game - call after sign-in and after creating/accepting a challenge. */
  refreshChallengeEligibility() {
    const activeGameId = getActiveGameId(this.games);
    if (!this.currentUser || !activeGameId) {
      this.challengeEligibility = null;
      this.challengeEligibilityGameId = null;
      return;
    }
    this.challengeEligibilityGameId = activeGameId;
    getChallengeEligibility(activeGameId)
      .then((eligibility) => {
        if (this.challengeEligibilityGameId !== activeGameId) return;
        this.challengeEligibility = eligibility;
        if (this.isVisible()) this.render();
      })
      .catch((err) =>
        console.warn("Could not load challenge eligibility:", err),
      );
  }

  setMyPredictions(predictions: MyPrediction[]) {
    this.myPredictions = new Map(predictions.map((p) => [p.gameId, p]));
    this.myTotalScore = predictions.reduce((sum, p) => sum + (p.score ?? 0), 0);
    if (this.isVisible()) this.render();
  }

  get totalScore() {
    return this.myTotalScore;
  }

  setMyLeagues(leagues: LeagueInfo[]) {
    this.myLeagues = leagues;
    if (this.isVisible()) this.render();
  }

  /** Shows a visible error banner - used so remote bug reports include the real reason, not just "nothing happened". */
  setAuthError(message: string | null) {
    this.authError = message;
    if (this.isVisible()) this.render();
  }

  show() {
    this.container.classList.remove("hidden");
    this.refreshChallengeEligibility();
    this.loadLeaderboard();
    this.render();
  }

  hide() {
    this.container.classList.add("hidden");
  }

  private loadLeaderboard() {
    if (this.leaderboard && Date.now() - this.leaderboardFetchedAt < LEADERBOARD_TTL_MS) return;
    getLeaderboard()
      .then(({ overall }) => {
        this.leaderboard = overall;
        this.leaderboardError = false;
        this.leaderboardFetchedAt = Date.now();
        if (this.isVisible()) this.render();
      })
      .catch((err) => {
        console.warn("Could not load leaderboard preview:", err);
        this.leaderboardError = true;
        if (this.isVisible()) this.render();
      });
  }

  // ------------------------------------------------------------------ data

  private get upcomingGames() {
    return this.games.filter((g) => !g.result);
  }

  private get finishedGames() {
    return this.games.filter((g) => g.result);
  }

  /** The game the hero is about: the one open for predictions, else the next upcoming one. */
  private get heroGame(): ScheduleGame | undefined {
    const activeId = getActiveGameId(this.games);
    return this.games.find((g) => g.id === activeId) ?? this.upcomingGames[0];
  }

  private get myRank(): number | null {
    if (!this.currentUser || !this.leaderboard) return null;
    const i = this.leaderboard.findIndex((r) => r.uid === this.currentUser!.uid);
    return i >= 0 ? i + 1 : null;
  }

  // ---------------------------------------------------------------- render

  private render() {
    const scrollY = window.scrollY;
    this.container.innerHTML = "";

    const page = el("div", "screen screen--wide home");
    // The page's one h1, for screen readers and search; visually the hero leads.
    page.appendChild(el("h1", "sr-only", esc(t("home.title"))));

    if (this.authError) {
      const banner = el("div", "banner banner--danger home-banner", `${icon("alert")}<p dir="auto"></p>`);
      banner.setAttribute("role", "alert");
      banner.querySelector("p")!.textContent = this.authError;
      page.appendChild(banner);
    }

    // One 12-column grid: my season across the top, schedule (8) beside the
    // leaders (4).
    const grid = el("div", "home-grid");
    const last = this.renderLastGame();
    if (last) grid.appendChild(last);
    grid.appendChild(this.currentUser ? this.renderPersonalStrip() : this.renderSignInCard());
    grid.appendChild(this.renderSchedule());
    // The leaderboard and the KSP card share one column so the card sits right under the table.
    const side = el("div", "home-side");
    side.appendChild(this.renderLeadersPreview());
    side.appendChild(this.renderKspCard());
    grid.appendChild(side);
    page.appendChild(grid);

    this.container.appendChild(this.renderTicker());
    this.container.appendChild(this.renderHero());
    this.container.appendChild(page);
    this.container.appendChild(this.renderFooter());
    this.scrollTickerToCurrent();
    // Re-renders happen in place (data arriving, tab switches) - keep the reader where they were.
    if (scrollY) window.scrollTo({ top: scrollY });
  }

  // ---- 0. Scoreboard ticker (every game of the season, like a broadcast bug) ----
  private renderTicker(): HTMLElement {
    const bar = el("nav", "ticker");
    bar.setAttribute("aria-label", t("home.ticker.label"));
    const track = el("div", "ticker__track");
    const heroId = this.heroGame?.id;
    const activeId = getActiveGameId(this.games);

    this.games.forEach((game) => {
      const predicted = this.myPredictions.has(game.id);
      const isActive = game.id === activeId;
      const enterable = !!game.result || predicted || isActive;
      const tile = el("button", `ticker__game${game.id === heroId ? " is-next" : ""}`);
      tile.type = "button";
      tile.dataset.gameId = game.id;
      if (enterable) tile.addEventListener("click", () => this.actions.onEnterGame(game));
      else tile.disabled = true;

      const home = TEAMS[game.homeTeamId];
      const away = TEAMS[game.awayTeamId];
      const status = game.result
        ? t("home.ticker.final")
        : `${shortDate(game.date)} · ${game.time ?? t("home.row.tbd")}`;
      const homeWon = !!game.result && game.result.home > game.result.away;
      const awayWon = !!game.result && game.result.away > game.result.home;
      const line = (tm: typeof home, score: number | undefined, won: boolean) => `
        <span class="ticker__team${game.result && !won ? " is-loser" : ""}">
          ${tm ? `<img src="${tm.logo}" alt="" width="20" height="20" loading="lazy" />` : ""}
          <span class="ticker__name" dir="auto">${esc(tm ? teamName(tm) : "")}</span>
          ${score !== undefined ? `<span class="ticker__score num">${score}</span>` : ""}
        </span>`;
      tile.innerHTML = `
        <span class="ticker__status">
          <span class="num">${status}</span>
          ${predicted && !game.result ? `<span class="ticker__mark">${icon("check", { size: "sm" })}</span>` : ""}
          ${PRIZE_GAME_IDS.has(game.id) ? `<span class="ticker__prize">${icon("gift", { size: "sm" })}</span>` : ""}
        </span>
        ${line(home, game.result?.home, homeWon)}
        ${line(away, game.result?.away, awayWon)}`;
      track.appendChild(tile);
    });
    bar.appendChild(track);
    return bar;
  }

  /** Brings the next game into view at the start of the ticker (not the season opener). */
  private scrollTickerToCurrent() {
    const track = this.container.querySelector<HTMLElement>(".ticker__track");
    const next = track?.querySelector<HTMLElement>(".ticker__game.is-next");
    if (!track || !next) return;
    const prev = next.previousElementSibling as HTMLElement | null;
    const target = prev ?? next;
    const rtl = getComputedStyle(track).direction === "rtl";
    const tile = target.getBoundingClientRect();
    const box = track.getBoundingClientRect();
    // Align the tile to the track's start edge, whatever the scroll direction convention.
    track.scrollLeft += rtl ? tile.right - box.right : tile.left - box.left;
  }

  // ---- 1. Hero: the next game, full-bleed over a match photo ----
  private renderHero(): HTMLElement {
    const game = this.heroGame;
    const hero = el("section", "hero home-hero");
    hero.setAttribute("aria-labelledby", "hero-overline");

    if (!game) {
      hero.classList.add("hero--empty");
      hero.innerHTML = `
        ${photoLayer("empty", "hero__photo")}
        <div class="hero__inner"><div class="hero__content">
          <h2 class="hero__empty-title">${t("home.hero.empty")}</h2>
          <p class="hero__empty-text">${t("home.hero.emptyText")}</p>
        </div></div>`;
      return hero;
    }

    const home = TEAMS[game.homeTeamId];
    const away = TEAMS[game.awayTeamId];
    const prize = PRIZE_GAME_IDS.get(game.id);
    const lockAt = gameDateTime(game).getTime() - SCORE_LOCK_MS;
    const parts = countdownParts(lockAt - Date.now());

    // Home team on the start side, away on the end side - the broadcast convention.
    const team = (tm: typeof home, side: "home" | "away") =>
      `<div class="hero__team hero__team--${side}">
         ${tm ? `<span class="logo-disc logo-disc--xl"><img src="${tm.logo}" alt="" /></span>` : ""}
         <span class="hero__team-name" dir="auto">${esc(tm ? teamName(tm) : "")}</span>
         <span class="hero__team-role">${side === "home" ? t("home.row.home") : t("home.hero.guest")}</span>
       </div>`;

    hero.innerHTML = `
      ${photoLayer(game.id, "hero__photo")}
      <div class="hero__inner">
        <p class="hero__top">
          <span class="hero__eyebrow" id="hero-overline">${t("home.hero.next")}</span>
          <span class="hero__comp" dir="auto">${esc(tDynamic(game.competition))}</span>
          ${prize ? `<span class="tag tag--gold hero__prize-tag">${icon("gift")}${t("home.game.prizeBadge")}</span>` : ""}
        </p>
        <div class="hero__matchup">
          ${team(home, "home")}
          <div class="hero__when">
            <span class="hero__date num--display">${shortDate(game.date)}</span>
            <span class="hero__time">${game.time ?? t("home.game.timeTBD")}</span>
          </div>
          ${team(away, "away")}
        </div>
        <div class="hero__countdown">
          ${
            parts
              ? `<p class="countdown__caption">${t("home.hero.lockIn")}</p>
                 <div class="countdown" data-lock-at="${lockAt}" role="timer" aria-label="${t("home.hero.lockIn")}">
                   ${this.countdownUnit("d", parts.d, t("home.countdown.days"))}
                   ${this.countdownUnit("h", parts.h, t("home.countdown.hours"))}
                   ${this.countdownUnit("m", parts.m, t("home.countdown.minutes"))}
                 </div>`
              : `<div class="countdown is-locked">${icon("lock")}<span>${t("common.countdown.locked")}</span></div>`
          }
        </div>
        <div class="hero__actions"></div>
      </div>
    `;

    if (isSponsoredGame(game.id)) hero.querySelector(".hero__countdown")?.after(sponsorStrip("hero", game.id));
    attachHeroVideo(hero, game.id);
    const actions = hero.querySelector<HTMLElement>(".hero__actions")!;
    actions.appendChild(this.buildHeroCta(game));
    actions.appendChild(this.shareButtonFor(game, "hero__share", true));

    if (prize) {
      const prizeLine = el("p", "hero__prize", `${icon("gift", { size: "sm" })}<span dir="auto"></span>`);
      prizeLine.querySelector("span")!.textContent = t("home.game.prizeLabel", { prize: tDynamic(prize) });
      actions.appendChild(prizeLine);

      const linkUrl = PRIZE_LINK_URLS.get(game.id);
      if (linkUrl) {
        const link = el("a", "btn btn--ghost btn--sm hero__prize-link", `<span>${t("home.game.festivalDetails")}</span>${icon("external", { size: "sm" })}`);
        link.href = linkUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.addEventListener("click", () => trackLinkEvent(`prize_link_${game.id}`));
        actions.appendChild(link);
      }
    }

    if (CHALLENGE_FEATURE_ENABLED && this.currentUser && game.id === getActiveGameId(this.games)) {
      const alreadyInChallenge =
        this.challengeEligibilityGameId === game.id &&
        this.challengeEligibility?.alreadyInChallenge;
      if (!alreadyInChallenge) {
        const challengeBtn = el("button", "btn btn--secondary hero__challenge", `${icon("zap")}<span>${t("challenge.gameBtn")}</span>`);
        challengeBtn.type = "button";
        challengeBtn.addEventListener("click", () => this.actions.onChallengeGame(game));
        actions.appendChild(challengeBtn);
      }
    }

    return hero;
  }

  /**
   * The most recent finished game stays on the home page: final score with
   * both crests, my points for it, a way into the full breakdown, and its
   * video clips (src/config/videos.ts).
   */
  private renderLastGame(): HTMLElement | null {
    const finished = this.finishedGames;
    const game = finished[finished.length - 1];
    if (!game?.result) return null;
    const home = TEAMS[game.homeTeamId];
    const away = TEAMS[game.awayTeamId];
    const r = game.result;
    const usHome = game.homeTeamId === "jerusalem";
    const us = usHome ? r.home : r.away;
    const them = usHome ? r.away : r.home;
    const won = us > them;
    const mine = this.myPredictions.get(game.id);
    const pts = mine?.score;

    const section = el("section", "card last-game");
    section.setAttribute("aria-labelledby", "last-game-title");
    const side = (tm: typeof home, score: number, winner: boolean) => `
      <div class="last-game__team${winner ? " is-winner" : ""}">
        ${tm ? `<span class="logo-disc logo-disc--lg"><img src="${tm.logo}" alt="" /></span>` : ""}
        <span class="last-game__name" dir="auto">${esc(tm ? teamName(tm) : "")}</span>
        <span class="last-game__score num--display">${score}</span>
      </div>`;
    section.innerHTML = `
      <div class="last-game__result">
        <header class="last-game__head">
          <h2 id="last-game-title">${t("home.lastGame.title")}</h2>
          <span class="last-game__badge ${won ? "is-win" : "is-loss"}">${won ? t("home.lastGame.win") : t("home.lastGame.loss")}</span>
        </header>
        <p class="last-game__meta" dir="auto">${esc(tDynamic(game.competition))} · <span class="num">${shortDate(game.date)}</span></p>
        <div class="last-game__teams">
          ${side(home, r.home, r.home > r.away)}
          ${side(away, r.away, r.away > r.home)}
        </div>
        ${
          mine
            ? `<p class="last-game__mine${pts ? " is-earned" : ""}"><span class="num--display">${pts != null ? `+${pts}` : "–"}</span><span>${t("home.lastGame.myPoints")}</span></p>`
            : `<p class="last-game__mine is-none">${t("home.lastGame.noPrediction")}</p>`
        }
      </div>
`;
    const nClips = clipsForGame(game.id).length;
    const cta = el(
      "button",
      "btn btn--primary last-game__cta",
      `<span>${t("home.lastGame.open")}</span>${icon("arrowForward", { size: "sm" })}`,
    );
    cta.type = "button";
    cta.addEventListener("click", () => this.actions.onEnterGame(game));
    const actions = el("div", "last-game__actions");
    actions.appendChild(cta);
    actions.appendChild(this.shareButtonFor(game, "last-game__share", true));
    if (nClips) actions.appendChild(el("span", "last-game__clips", `${icon("play", { size: "sm" })}<span>${esc(t("home.lastGame.clips", { n: nClips }))}</span>`));
    section.querySelector(".last-game__result")!.appendChild(actions);
    return section;
  }

  private countdownUnit(key: string, value: string, label: string): string {
    return `<div class="countdown__unit">
      <span class="countdown__value num--display" data-part="${key}">${value}</span>
      <span class="countdown__label">${label}</span>
    </div>`;
  }

  /** Personal link of one game, shareable from any card that shows it. */
  private shareButtonFor(game: ScheduleGame, className: string, labeled = false): HTMLElement {
    const opp = opponentOf(game).team;
    const text = t("prediction.header.subtitle", {
      opponent: opp ? teamName(opp) : "",
      date: game.date,
    });
    return shareGameButton({ url: gameUrl(game.id), text, className, labeled });
  }

  /** Same states as the old game card: view/edit, predict, or a locked/not-yet grey button. */
  private buildHeroCta(game: ScheduleGame): HTMLElement {
    const btn = el("button", "btn hero__cta");
    btn.type = "button";
    const alreadyPredicted = this.myPredictions.has(game.id);
    const isActive = game.id === getActiveGameId(this.games);

    if (alreadyPredicted) {
      btn.classList.add("btn--primary");
      btn.innerHTML = `${icon("check")}<span>${
        isScoreLocked(game) ? t("home.game.viewMyPrediction") : t("home.hero.viewOrEdit")
      }</span>`;
      btn.addEventListener("click", () => this.actions.onEnterGame(game));
    } else if (isActive) {
      btn.classList.add("btn--primary");
      btn.innerHTML = `<span>${t("home.game.predict")}</span>${icon("arrowForward")}`;
      btn.addEventListener("click", () => this.actions.onEnterGame(game));
    } else {
      btn.classList.add("btn--locked");
      btn.disabled = true;
      btn.innerHTML = `${icon("lock")}<span>${
        isScoreLocked(game) ? t("home.game.locked") : t("home.game.opensAfterPrevious")
      }</span>`;
    }
    return btn;
  }

  // ---- 2. Personal strip ----
  private renderPersonalStrip(): HTMLElement {
    const strip = el("section", "card personal-strip");
    strip.setAttribute("aria-label", t("home.strip.label"));
    strip.appendChild(el("header", "card__head", `<h2>${t("home.strip.title")}</h2>`));
    const cellsWrap = el("div", "personal-strip__cells");
    strip.appendChild(cellsWrap);
    const rank = this.myRank;
    const cells: [string, string, () => void][] = [
      [String(this.myTotalScore), t("home.strip.score"), () => this.actions.onOpenLeaderboard()],
      [rank !== null ? `#${rank}` : "–", t("home.strip.rank"), () => this.actions.onOpenLeaderboard()],
      [String(this.myLeagues.length), t("home.strip.leagues"), () => this.actions.onOpenLeagues()],
    ];
    cells.forEach(([value, label, fn]) => {
      const b = el("button", "stat personal-strip__cell", `<span class="stat__value">${ltr(value)}</span><span class="stat__label">${label}</span>`);
      b.type = "button";
      b.addEventListener("click", fn);
      cellsWrap.appendChild(b);
    });
    return strip;
  }

  private renderSignInCard(): HTMLElement {
    const card = el(
      "section",
      "card signin-card",
      `<div class="signin-card__text">
         <h2 class="t-h3">${t("home.signInCard.title")}</h2>
         <p class="c-2 t-small">${t("home.signInCard.text")}</p>
       </div>`,
    );
    const btn = el("button", "btn btn--secondary btn--block", `${icon("logIn", { className: "icon--dir" })}<span>${t("home.signIn")}</span>`);
    btn.type = "button";
    btn.addEventListener("click", () => this.actions.onSignIn());
    card.appendChild(btn);
    return card;
  }

  // ---- 4. Season schedule ----
  private renderSchedule(): HTMLElement {
    const section = el("section", "card card--flush home-schedule");
    section.setAttribute("aria-labelledby", "schedule-title");
    const head = el("header", "card__head", `<h2 id="schedule-title">${t("home.schedule.title")}</h2>`);
    section.appendChild(head);

    const upcoming = this.upcomingGames;
    const finished = this.finishedGames;

    const seg = el("div", "tabs home-schedule__tabs");
    seg.setAttribute("role", "group");
    const tabs: ["upcoming" | "finished", string, number][] = [
      ["upcoming", t("home.tab.upcomingShort"), upcoming.length],
      ["finished", t("home.tab.finishedShort"), finished.length],
    ];
    tabs.forEach(([id, label, n]) => {
      const b = el("button", "tabs__btn", `<span>${label}</span><span class="tabs__count">${n}</span>`);
      b.type = "button";
      b.setAttribute("aria-pressed", String(this.activeTab === id));
      b.addEventListener("click", () => {
        if (this.activeTab === id) return;
        this.activeTab = id;
        this.render();
      });
      seg.appendChild(b);
    });
    head.appendChild(seg);

    // List | calendar
    const views = el("div", "segmented segmented--sm home-schedule__views");
    views.setAttribute("role", "group");
    ([
      ["list", "list", t("home.schedule.view.list")],
      ["calendar", "calendar", t("home.schedule.view.calendar")],
    ] as const).forEach(([id, ic, label]) => {
      const b = el("button", "segmented__btn", `${icon(ic, { size: "sm" })}<span>${label}</span>`);
      b.type = "button";
      b.setAttribute("aria-pressed", String(this.scheduleView === id));
      b.addEventListener("click", () => {
        if (this.scheduleView === id) return;
        this.scheduleView = id;
        try {
          localStorage.setItem("scheduleView", id);
        } catch {
          /* private mode - the choice just isn't remembered */
        }
        this.render();
      });
      views.appendChild(b);
    });
    head.appendChild(views);

    if (this.scheduleView === "calendar") {
      seg.remove();
      section.classList.add("is-calendar");
      section.appendChild(this.renderCalendar());
      return section;
    }

    const list = el("div", "schedule-list");
    const rows: ScheduleEntry[] =
      this.activeTab === "upcoming" ? this.upcomingEntries(upcoming) : finished.slice().reverse().map((game) => ({ game }));
    const heroId = this.heroGame?.id;
    const activeId = getActiveGameId(this.games);
    // The next few games; the rest of the season is one tap (or the calendar) away.
    const LIMIT = 6;
    const shown = this.showAllGames ? rows : rows.slice(0, LIMIT);
    shown.forEach((entry) =>
      list.appendChild(
        "game" in entry
          ? this.buildGameRow(entry.game, entry.game.id === heroId, entry.game.id === activeId)
          : this.buildStageRow(entry.stage),
      ),
    );
    if (rows.length === 0) {
      list.appendChild(el("p", "list-row c-2", t("home.schedule.empty")));
    }
    if (rows.length > LIMIT) {
      const more = el(
        "button",
        "schedule-more",
        `<span>${this.showAllGames ? t("home.schedule.showLess") : t("home.schedule.showAll", { n: rows.length })}</span>${icon("chevronForward", { size: "sm", className: this.showAllGames ? "is-up" : "is-down" })}`,
      );
      more.type = "button";
      more.addEventListener("click", () => {
        this.showAllGames = !this.showAllGames;
        this.render();
      });
      list.appendChild(more);
    }
    section.appendChild(list);
    return section;
  }

  /** Upcoming games with the EuroCup playoff windows slotted in by start date. */
  private upcomingEntries(upcoming: ScheduleGame[]): ScheduleEntry[] {
    const entries: { at: number; entry: ScheduleEntry }[] = [
      ...upcoming.map((game) => ({ at: Number(parseGameDate(game.date)), entry: { game } })),
      ...upcomingStages(this.games).map((stage) => ({ at: Number(stage.start), entry: { stage } })),
    ];
    return entries.sort((a, b) => a.at - b.at).map((e) => e.entry);
  }

  /** A playoff round whose opponent and exact days are not known yet. */
  private buildStageRow(stage: PlayoffStage): HTMLElement {
    const row = el(
      "div",
      "list-row game-row stage-row",
      `<span class="game-row__info">
         <span class="game-row__when">${esc(t(`eurocup.dates.${stage.key}`))}</span>
         <span class="game-row__comp" dir="auto">${esc(t("home.stage.comp"))} · ${esc(t("home.stage.bo3"))}</span>
       </span>
       <span class="game-row__match">
         <span class="game-row__team is-home">
           <span class="game-row__logo"><img src="${import.meta.env.BASE_URL}logos/eurocup.png" alt="" width="28" height="28" loading="lazy" /></span>
           <span class="game-row__name" dir="auto">${esc(t(`eurocup.round.${stage.key}`))}</span>
         </span>
       </span>
       <span class="game-row__end"><span class="tag">${esc(t("home.stage.cond"))}</span></span>`,
    );
    const wrap = el("div", "game-row-wrap");
    wrap.appendChild(row);
    return wrap;
  }

  /**
   * One game, EuroLeague results-list style: date and competition, then the
   * home team on the start side and the away team on the end side, with the
   * two scores (winner filled) or "vs" between them.
   */
  private buildGameRow(game: ScheduleGame, isHero: boolean, isActive: boolean): HTMLElement {
    const prize = PRIZE_GAME_IDS.get(game.id);
    const predicted = this.myPredictions.has(game.id);
    const enterable = !!game.result || predicted || isActive;

    const row = el("button", `list-row game-row${isHero ? " is-next" : ""}`);
    row.type = "button";
    if (enterable) row.addEventListener("click", () => this.actions.onEnterGame(game));
    else row.disabled = true;

    const r = game.result;
    const homeWon = !!r && r.home > r.away;
    const awayWon = !!r && r.away > r.home;
    const side = (teamId: string, score: number | undefined, won: boolean, role: "home" | "away") => {
      const tm = TEAMS[teamId];
      return `<span class="game-row__team is-${role}${won ? " is-winner" : ""}${teamId === "jerusalem" ? " is-us" : ""}">
          <span class="game-row__logo">${tm ? `<img src="${tm.logo}" alt="" width="28" height="28" loading="lazy" />` : ""}</span>
          <span class="game-row__name" dir="auto">${esc(tm ? teamName(tm) : "")}</span>
          ${score !== undefined ? `<span class="game-row__score">${score}</span>` : ""}
        </span>`;
    };

    let end = "";
    if (r) {
      const mine = this.myPredictions.get(game.id);
      const pts = mine?.score;
      end = mine
        ? `<span class="game-row__pts${pts ? " is-earned" : ""}"><span class="num">${pts != null ? `+${pts}` : "–"}</span><span>${t("home.row.myPoints")}</span></span>`
        : `<span class="game-row__later">${t("home.row.noPrediction")}</span>`;
    } else if (predicted) {
      end = `<span class="tag tag--success">${icon("check")}${t("home.row.predicted")}</span>`;
    } else if (isActive) {
      end = `<span class="btn btn--primary btn--sm game-row__cta">${t("home.row.predict")}</span>`;
    } else if (isScoreLocked(game)) {
      end = `<span class="tag">${icon("lock")}${t("home.row.locked")}</span>`;
    } else {
      end = `<span class="game-row__later">${t("home.row.later")}</span>`;
    }

    row.innerHTML = `
      <span class="game-row__info">
        <span class="game-row__when"><span class="num">${shortDate(game.date)}</span> · <span class="num">${game.time ?? t("home.row.tbd")}</span></span>
        <span class="game-row__comp" dir="auto">${esc(tDynamic(game.competition))}${
          prize ? ` <span class="game-row__prize" title="${esc(tDynamic(prize))}">${icon("gift", { size: "sm" })}</span>` : ""
        }</span>
      </span>
      <span class="game-row__match${r ? " is-final" : ""}">
        ${side(game.homeTeamId, r?.home, homeWon, "home")}
        ${r ? "" : `<span class="game-row__vs">${t("home.game.vs")}</span>`}
        ${side(game.awayTeamId, r?.away, awayWon, "away")}
      </span>
      <span class="game-row__end">${end}</span>
    `;
    const wrap = el("div", "game-row-wrap");
    wrap.append(row, this.shareButtonFor(game, "game-row__share"));
    return wrap;
  }

  /**
   * Month grid, Sunday first (Israeli week). Every game day carries the
   * opponent's crest, home/away and the tip-off time - or the result once
   * it's played. Arrows move between the season's months only.
   */
  private renderCalendar(): HTMLElement {
    const wrap = el("div", "calendar");
    if (this.games.length === 0) {
      wrap.appendChild(el("p", "list-row c-2", t("home.schedule.empty")));
      return wrap;
    }
    const dates = this.games.map((g) => parseGameDate(g.date));
    const stages = upcomingStages(this.games);
    const stageDays = new Map<string, { stage: PlayoffStage; isStart: boolean }>();
    stages.forEach((stage) => {
      for (let d = new Date(stage.start); d <= stage.end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
        stageDays.set(dayKey(d), { stage, isStart: dayKey(d) === dayKey(stage.start) });
      }
    });
    const first = new Date(Math.min(...dates.map(Number)));
    const last = new Date(Math.max(...dates.map(Number), ...stages.map((s) => Number(s.end))));
    const firstMonth = new Date(first.getFullYear(), first.getMonth(), 1);
    const lastMonth = new Date(last.getFullYear(), last.getMonth(), 1);
    if (!this.calendarMonth) {
      const anchor = this.heroGame ? parseGameDate(this.heroGame.date) : new Date();
      const m = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      this.calendarMonth = m < firstMonth ? firstMonth : m > lastMonth ? lastMonth : m;
    }
    const month = this.calendarMonth;
    const locale = getLang() === "he" ? "he-IL" : "en-GB";

    const byDay = new Map<string, ScheduleGame[]>();
    this.games.forEach((g, i) => {
      const k = dayKey(dates[i]);
      byDay.set(k, [...(byDay.get(k) ?? []), g]);
    });

    // Header: ‹ month year ›
    const nav = el("div", "calendar__nav");
    const step = (delta: number) => {
      this.calendarMonth = new Date(month.getFullYear(), month.getMonth() + delta, 1);
      this.render();
    };
    const prev = el("button", "btn btn--ghost btn--icon calendar__arrow", icon("chevronForward", { className: "calendar__prev" }));
    prev.type = "button";
    prev.setAttribute("aria-label", t("calendar.prev"));
    prev.disabled = month <= firstMonth;
    prev.addEventListener("click", () => step(-1));
    const next = el("button", "btn btn--ghost btn--icon calendar__arrow", icon("chevronForward", { className: "calendar__next" }));
    next.type = "button";
    next.setAttribute("aria-label", t("calendar.next"));
    next.disabled = month >= lastMonth;
    next.addEventListener("click", () => step(1));
    const title = el("h3", "calendar__title");
    title.textContent = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(month);
    const monthGames = this.games.filter((_, i) => dates[i].getMonth() === month.getMonth() && dates[i].getFullYear() === month.getFullYear()).length;
    const count = el("span", "calendar__count", esc(t("calendar.gamesInMonth", { n: monthGames })));
    const titles = el("div", "calendar__titles");
    titles.append(title, count);
    nav.append(prev, titles, next);
    wrap.appendChild(nav);

    // Weekday row
    const grid = el("div", "calendar__grid");
    grid.setAttribute("role", "grid");
    const wd = new Intl.DateTimeFormat(locale, { weekday: "short" });
    for (let i = 0; i < 7; i++) {
      // 2023-01-01 was a Sunday
      grid.appendChild(el("span", "calendar__wd", esc(wd.format(new Date(2023, 0, 1 + i)))));
    }

    const lead = month.getDay();
    const daysIn = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const todayKey = dayKey(new Date());
    const holidays = holidaysBetween(
      new Date(month.getFullYear(), month.getMonth(), 1, 12),
      new Date(month.getFullYear(), month.getMonth() + 1, 0, 12),
    );
    /** Class and label markup for the holidays that fall on this day. */
    const holidayOf = (date: Date) => {
      const list = holidays.get(dayKey(date)) ?? [];
      if (!list.length) return { cls: "", html: "", names: "" };
      const names = list.map((h) => t(`holiday.${h.id}`));
      return {
        cls: ` has-holiday${list.some((h) => h.off) ? " is-day-off" : ""}`,
        html: `<span class="calendar__hol${list.every((h) => h.eve) ? " is-eve" : ""}">${esc(names.join(" · "))}</span>`,
        names: names.join(", "),
      };
    };
    let anyHoliday = false;
    const heroId = this.heroGame?.id;
    const activeId = getActiveGameId(this.games);
    for (let i = 0; i < lead; i++) grid.appendChild(el("span", "calendar__day is-blank"));

    for (let d = 1; d <= daysIn; d++) {
      const date = new Date(month.getFullYear(), month.getMonth(), d);
      const games = byDay.get(dayKey(date)) ?? [];
      const game = games[0];
      const isToday = dayKey(date) === todayKey;
      const hol = holidayOf(date);
      if (hol.cls) anyHoliday = true;
      if (!game) {
        const stageDay = stageDays.get(dayKey(date));
        if (stageDay) {
          const { stage, isStart } = stageDay;
          grid.appendChild(
            el(
              "div",
              `calendar__day is-stage${isStart ? " is-stage-start" : ""}${isToday ? " is-today" : ""}${hol.cls}`,
              `<span class="calendar__date">${d}</span>${
                isStart
                  ? `<span class="calendar__crest"><img src="${import.meta.env.BASE_URL}logos/eurocup.png" alt="" loading="lazy" /></span>
                     <span class="calendar__stage">${esc(t(`home.stage.short.${stage.key}`))}</span>`
                  : ""
              }${hol.html}`,
            ),
          );
          continue;
        }
        const plain = el("span", `calendar__day${isToday ? " is-today" : ""}${hol.cls}`, `<span class="calendar__date">${d}</span>${hol.html}`);
        if (hol.names) plain.title = hol.names;
        grid.appendChild(plain);
        continue;
      }
      const { team: opp, isHome } = opponentOf(game);
      const predicted = this.myPredictions.has(game.id);
      const isActive = game.id === activeId;
      const enterable = !!game.result || predicted || isActive;
      const r = game.result;
      let status = `<span class="calendar__time">${game.time ?? t("home.row.tbd")}</span>`;
      let won: boolean | null = null;
      if (r) {
        const us = isHome ? r.home : r.away;
        const them = isHome ? r.away : r.home;
        won = us > them;
        status = `<span class="calendar__result ${won ? "is-win" : "is-loss"}"><b>${won ? t("home.row.win") : t("home.row.loss")}</b><span dir="ltr">${us}-${them}</span></span>`;
      } else if (predicted) {
        status = `<span class="calendar__time">${icon("check", { size: "sm" })}${game.time ?? ""}</span>`;
      }
      const cell = el(
        enterable ? "button" : "div",
        `calendar__day has-game${isHome ? " is-home" : " is-away"}${game.id === heroId ? " is-next" : ""}${isToday ? " is-today" : ""}${PRIZE_GAME_IDS.has(game.id) ? " has-prize" : ""}${hol.cls}`,
        `<span class="calendar__date">${d}</span>
         <span class="calendar__crest">${opp ? `<img src="${opp.logo}" alt="" loading="lazy" />` : ""}</span>
         <span class="calendar__opp" dir="auto">${esc(opp ? teamName(opp) : "")}</span>
         <span class="calendar__ha">${isHome ? t("home.row.home") : t("home.row.away")}</span>
         ${status}${hol.html}`,
      );
      cell.setAttribute(
        "aria-label",
        `${d} – ${opp ? teamName(opp) : ""}, ${isHome ? t("home.row.home") : t("home.row.away")}${hol.names ? `, ${hol.names}` : ""}`,
      );
      if (cell instanceof HTMLButtonElement) {
        cell.type = "button";
        cell.addEventListener("click", () => this.actions.onEnterGame(game));
      }
      grid.appendChild(cell);
    }
    wrap.appendChild(grid);

    wrap.appendChild(
      el(
        "p",
        "calendar__legend",
        `<span><i class="calendar__key is-home"></i>${t("home.row.home")}</span>
         <span><i class="calendar__key is-away"></i>${t("home.row.away")}</span>
         <span><i class="calendar__key is-next"></i>${t("home.hero.next")}</span>${
           stages.length ? `
         <span><i class="calendar__key is-stage"></i>${esc(t("home.stage.legend"))}</span>` : ""
         }${
           anyHoliday ? `
         <span><i class="calendar__key is-holiday"></i>${esc(t("holiday.legend"))}</span>` : ""
         }`,
      ),
    );
    return wrap;
  }

  // ---- 5. Leaderboard preview ----
  private renderLeadersPreview(): HTMLElement {
    const section = el("section", "card card--flush home-leaders");
    section.setAttribute("aria-labelledby", "leaders-title");
    const head = el("header", "card__head", `<h2 id="leaders-title">${t("home.leaders.title")}</h2>`);
    const all = el("button", "link-arrow", `<span>${t("home.leaders.all")}</span>${icon("arrowForward", { size: "sm" })}`);
    all.type = "button";
    all.addEventListener("click", () => this.actions.onOpenLeaderboard());
    head.appendChild(all);
    section.appendChild(head);

    if (this.leaderboard === null && !this.leaderboardError) {
      const list = el("div", "list");
      for (let i = 0; i < 5; i++) list.appendChild(el("span", "skeleton skeleton--row"));
      section.appendChild(list);
    } else if (!this.leaderboard || this.leaderboard.length === 0) {
      section.appendChild(el("p", "card c-2 t-small", this.leaderboardError ? t("leaderboard.error") : t("leaderboard.empty")));
    } else {
      section.appendChild(
        rankList(this.leaderboard, {
          meUid: this.currentUser?.uid,
          limit: 5,
          appendMe: true,
          compact: true,
        }),
      );
    }

    return section;
  }

  // KSP affiliate link: counted in our link-click stats and in PostHog (event ksp_click).
  private renderKspCard(): HTMLElement {
    const ksp = el(
      "a",
      "card ksp-card",
      `<span class="ksp-card__logo"><img src="logos/ksp.png" alt="KSP" width="64" height="27" loading="lazy" /></span>
       <span class="list-row__main">
         <span class="list-row__title">${t("home.ksp.title")}</span>
         <span class="list-row__meta">${t("home.ksp.text")}</span>
       </span>
       ${icon("external", { size: "sm", className: "c-3" })}`,
    );
    ksp.href = KSP_AFFILIATE_URL;
    ksp.target = "_blank";
    ksp.rel = "sponsored nofollow noopener noreferrer";
    ksp.addEventListener("click", () => {
      trackLinkEvent("ksp_affiliate_home");
      track("ksp_click", { placement: "home", signed_in: !!this.currentUser });
    });
    return ksp;
  }

  // ---- 6. Footer ----
  private renderFooter(): HTMLElement {
    const footer = el("footer", "site-footer");
    const inner = el("div", "site-footer__inner");
    footer.appendChild(inner);

    const wa = el(
      "a",
      "card wa-card",
      `<span class="wa-card__icon">${icon("whatsapp", { size: "lg" })}</span>
       <span class="list-row__main">
         <span class="list-row__title">${t("home.whatsappGroup.title")}</span>
         <span class="list-row__meta">${t("home.whatsappGroup.text")}</span>
       </span>
       ${icon("chevronForward", { className: "c-3" })}`,
    );
    wa.href = WHATSAPP_GROUP_URL;
    wa.target = "_blank";
    wa.rel = "noopener noreferrer";
    wa.setAttribute("aria-label", t("home.whatsappGroup.label"));
    inner.appendChild(wa);

    const links = el("nav", "home-footer__links");
    links.setAttribute("aria-label", t("home.footer.label"));
    const add = (label: string, fn: () => void, lang?: string) => {
      const b = el("button", "link-btn");
      b.type = "button";
      b.textContent = label;
      if (lang) b.lang = lang;
      b.addEventListener("click", fn);
      links.appendChild(b);
    };
    add(t("home.about"), () => this.actions.onOpenAbout());
    add(t("home.privacy"), () => this.actions.onOpenPrivacy());
    if (!isRunningStandalone()) add(t("home.installShort"), () => this.actions.onInstallClick());
    const other = getLang() === "he" ? "en" : "he";
    add(t(`lang.${other}`), () => setLang(other), other);
    inner.appendChild(links);
    inner.appendChild(el("div", "site-footer__brand", logoSVG({ className: "site-footer__logo" })));
    return footer;
  }
}
