import "@fontsource/karantina/hebrew-700.css";
import "@fontsource/karantina/latin-700.css";
import "@fontsource/barlow-condensed/latin-600.css";
import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource/ibm-plex-sans-hebrew/hebrew-400.css";
import "@fontsource/ibm-plex-sans-hebrew/hebrew-500.css";
import "@fontsource/ibm-plex-sans-hebrew/hebrew-700.css";
import "@fontsource/ibm-plex-sans-hebrew/latin-400.css";
import "@fontsource/ibm-plex-sans-hebrew/latin-500.css";
import "@fontsource/ibm-plex-sans-hebrew/latin-700.css";
import "./styles/tokens.css";
import "./styles/components.css";
import "./style.css";
import { initLang, t } from "./i18n/i18n";
import { HomeScreen } from "./home/HomeScreen";
import { PredictionScreen } from "./prediction/PredictionScreen";
import { LeaderboardScreen } from "./leaderboard/LeaderboardScreen";
import { AdminScreen } from "./admin/AdminScreen";
import { ScoringInfoScreen } from "./scoring/ScoringInfoScreen";
import { TimeKillerScreen } from "./media/TimeKillerScreen";
import { PrivacyPolicyScreen } from "./privacy/PrivacyPolicyScreen";
import { AboutScreen } from "./about/AboutScreen";
import { RosterScreen } from "./roster/RosterScreen";
import { EuroCupScreen } from "./eurocup/EuroCupScreen";
import { PlayerScreen } from "./roster/PlayerScreen";
import { CompareScreen } from "./roster/CompareScreen";
import { loadPlayerGames } from "./roster/stats";
import { NicknamePrompt } from "./nickname/NicknamePrompt";
import { CreateLeagueModal } from "./leagues/CreateLeagueModal";
import { JoinLeaguePrompt } from "./leagues/JoinLeaguePrompt";
import { LeaguesHubScreen } from "./leagues/LeaguesHubScreen";
import { CreateChallengeModal } from "./challenges/CreateChallengeModal";
import { JoinChallengePrompt } from "./challenges/JoinChallengePrompt";
import { MyChallengesScreen } from "./challenges/MyChallengesScreen";
import { CancellationNotice } from "./challenges/CancellationNotice";
import { SportsHomeScreen } from "./sportsHub/SportsHomeScreen";
import { LeaguesScreen } from "./sportsHub/LeaguesScreen";
import { TeamsScreen } from "./sportsHub/TeamsScreen";
import { TeamPageScreen } from "./sportsHub/TeamPageScreen";
import { InstallPrompt } from "./pwa/InstallPrompt";
import { auth, onAuthChange, setAdminFlag, signInWithGoogle } from "./firebase/firebase";
import {
  getMe,
  getGames,
  getPlayers,
  getPlayerGames,
  getMyPredictions,
  getMyLeagues,
  reportClientError,
  trackLinkEvent,
} from "./api/backend";
import type { ScheduleGame } from "./schedule/schedule";
import { registerBonusQuestions } from "./schedule/schedule";
import { registerGameVideos } from "./config/videos";
import type { Player } from "./prediction/types";
import { AppNav, type TabId } from "./ui/Nav";
import { skeleton } from "./ui/ScreenHeader";
import { initHoverEffects } from "./ui/hover";
import { identifyUser, initAnalytics, resetUser, track } from "./analytics";
import { getSponsorships } from "./api/backend";
import { getGameMedia } from "./api/backend";
import { registerHeroMedia } from "./home/heroVideo";
import { registerSponsorships } from "./sponsor/sponsor";
import { setGameInUrl, setPlayerInUrl } from "./ui/gameLink";

initHoverEffects();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((err) => {
      console.warn("Service worker registration failed:", err);
    });
  });
}

initLang();
initAnalytics("hapoel-jerusalem");

// Logs one "site_visit" link-event per browser tab session, tagged with the
// `?src=` query param if the entry link had one (e.g. `?src=wa-main-group`) -
// lets us tell apart traffic from different shared links/groups later.
function trackVisitSource() {
  const SESSION_KEY = "visitTracked";
  if (sessionStorage.getItem(SESSION_KEY)) return;
  sessionStorage.setItem(SESSION_KEY, "1");
  const src = new URLSearchParams(location.search).get("src");
  trackLinkEvent("site_visit", src);
}
trackVisitSource();

const installPrompt = new InstallPrompt();

// Catches anything that slips past every try/catch below, so a remote bug
// report doesn't depend on someone describing a blank/broken screen to us.
window.addEventListener("error", (e) => {
  reportClientError(e.message, "window.onerror");
});
window.addEventListener("unhandledrejection", (e) => {
  const reason = e.reason;
  reportClientError(
    reason instanceof Error ? reason.message : String(reason),
    "unhandledrejection",
  );
});

const root = (id: string) => document.getElementById(id)!;
const homeRootEl = root("home-root");

const nicknamePrompt = new NicknamePrompt();
const cancellationNotice = new CancellationNotice();

let homeScreenRef: HomeScreen | null = null;
let leaguesHubRef: LeaguesHubScreen | null = null;

/** Google sign-in from any entry point (top bar, home card, leagues tab). Errors surface on the home screen. */
function signIn() {
  signInWithGoogle().catch((e) => {
    console.error(e);
    const message = t("home.signInError", {
      msg: e instanceof Error ? e.message : String(e),
    });
    reportClientError(message, "HomeScreen:signIn");
    homeScreenRef?.setAuthError(message);
  });
}

// ---- Navigation shell -------------------------------------------------------
// Every screen keeps its own show()/hide(); this only makes sure exactly one is
// visible, the chrome reflects where we are, and the page starts at the top.

interface Screen {
  hide(): void;
}
const screens: Screen[] = [];
let currentShow: (() => void) | null = null;
let currentReshowsOnLangChange = false;

const nav = new AppNav({
  onTab: (tab) => navTo[tab](),
  onSignIn: signIn,
  onOpenScoringInfo: () => navTo.scoring(),
  onOpenTimeKiller: () => navTo.timeKiller(),
  onOpenEuroCup: () => navTo.eurocup(),
  onOpenLeagues: () => navTo.leagues(),
  onOpenSportsHub: () => navTo.sports(),
  onCreateLeague: () => createLeagueModal?.show(),
  onOpenMyChallenges: () => navTo.myChallenges(),
  onOpenAdmin: () => navTo.admin(),
  onInstall: () => installPrompt.showManual(),
  onOpenAbout: () => navTo.about(),
  onOpenPrivacy: () => navTo.privacy(),
});

function open(
  show: () => void,
  opts: { tab: TabId | null; flow?: boolean; reshowOnLang?: boolean },
) {
  nav.closeMore();
  const isFirst = currentShow === null;
  screens.forEach((s) => s.hide());
  nav.setActive(opts.tab);
  nav.setFlowMode(!!opts.flow);
  if (!opts.flow) track("screen_opened", { screen: opts.tab ?? "other" });
  if (!opts.flow) setGameInUrl(null);
  setPlayerInUrl(null);
  window.scrollTo({ top: 0 });
  currentShow = show;
  currentReshowsOnLangChange = !!opts.reshowOnLang;
  show();
  if (!isFirst) enterScreen();
}

/**
 * Page change: the new screen eases in (fade + short rise), and focus moves
 * to its heading so keyboard and screen-reader users land on the new page
 * instead of staying on a button that no longer exists.
 */
function enterScreen() {
  const main = document.getElementById("main");
  const root = main?.querySelector<HTMLElement>(":scope > div:not(.hidden)");
  if (!root) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduce && root.animate) {
    root.animate(
      [
        { opacity: 0, transform: "translateY(10px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 280, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    );
  }
  requestAnimationFrame(() => {
    const heading = root.querySelector<HTMLElement>("h1");
    const target = heading ?? main!;
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  });
}

// Screens that don't re-render themselves on a language switch get re-shown.
window.addEventListener("langchange", () => {
  if (currentReshowsOnLangChange) currentShow?.();
});

// Filled in by bootstrap() once games/players are loaded.
const navTo: Record<
  | "home"
  | "roster"
  | "leaderboard"
  | "leagues"
  | "scoring"
  | "timeKiller"
  | "eurocup"
  | "sports"
  | "myChallenges"
  | "admin"
  | "about"
  | "privacy",
  () => void
> = {
  home: () => {},
  roster: () => {},
  leaderboard: () => {},
  leagues: () => {},
  scoring: () => {},
  timeKiller: () => {},
  eurocup: () => {},
  sports: () => {},
  myChallenges: () => {},
  admin: () => {},
  about: () => {},
  privacy: () => {},
};

let createLeagueModal: CreateLeagueModal | null = null;

async function refreshMyPredictions() {
  if (!auth.currentUser) return;
  try {
    const list = await getMyPredictions();
    homeScreenRef?.setMyPredictions(list);
    nav.setScore(list.reduce((sum, p) => sum + (p.score ?? 0), 0));
  } catch (err) {
    console.warn("Could not load my predictions:", err);
  }
}

async function refreshMyLeagues() {
  if (!auth.currentUser) return;
  try {
    const leagues = await getMyLeagues();
    homeScreenRef?.setMyLeagues(leagues);
    leaguesHubRef?.setLeagues(leagues);
  } catch (err) {
    console.warn("Could not load my leagues:", err);
  }
}

onAuthChange(async (user) => {
  if (!user) {
    setAdminFlag(false);
    resetUser();
    homeScreenRef?.setMyPredictions([]);
    homeScreenRef?.setMyLeagues([]);
    leaguesHubRef?.setLeagues([]);
    return;
  }
  identifyUser(user.uid);
  homeScreenRef?.setAuthError(null);
  try {
    const me = await getMe();
    setAdminFlag(!!me.isAdmin);
    if (!me.nickname) nicknamePrompt.show(() => {});
  } catch (err) {
    console.warn("Could not check nickname:", err);
  }

  await refreshMyPredictions();
  await refreshMyLeagues();
  cancellationNotice.checkAndShow();
});

// /hapoel-jerusalem/?page=scoring goes straight to the scoring page: showing the home skeleton first looked like a jump.
const bootParams = new URLSearchParams(window.location.search);
const scoringLinkBoot = bootParams.get("page") === "scoring" && !bootParams.get("game");
if (!scoringLinkBoot) {
  homeRootEl.classList.remove("hidden");
  const bootSkeleton = document.createElement("div");
  bootSkeleton.className = "screen screen--wide";
  bootSkeleton.appendChild(skeleton("cards", 3));
  homeRootEl.appendChild(bootSkeleton);
}

async function bootstrap() {
  const earlyScoring = scoringLinkBoot ? new ScoringInfoScreen(root("scoring-info-root"), () => navTo.home()) : null;
  if (earlyScoring) open(() => earlyScoring.show(), { tab: "more", reshowOnLang: true });

  let games: ScheduleGame[] = [];
  let players: Player[] = [];
  try {
    [games, players] = await Promise.all([getGames(), getPlayers()]);
  } catch (err) {
    console.error("Could not load games/players:", err);
  }
  registerBonusQuestions(games);
  registerGameVideos(games);
  try {
    registerSponsorships(await getSponsorships());
  } catch {
    // No sponsorships available: nothing is shown.
  }
  try {
    registerHeroMedia(await getGameMedia());
  } catch {
    // No match-day videos available: the photo stays.
  }

  const goHome = () => navTo.home();

  const predictionScreen = new PredictionScreen(
    root("prediction-root"),
    goHome,
    players,
    () => refreshMyPredictions(),
  );

  const leaderboardScreen = new LeaderboardScreen(root("leaderboard-root"), goHome, games);

  createLeagueModal = new CreateLeagueModal(() => refreshMyLeagues());
  const joinLeaguePrompt = new JoinLeaguePrompt();
  const createChallengeModal = new CreateChallengeModal();
  const joinChallengePrompt = new JoinChallengePrompt();

  const adminScreen = new AdminScreen(root("admin-root"), games, goHome, players);
  const scoringInfoScreen = earlyScoring ?? new ScoringInfoScreen(root("scoring-info-root"), goHome);
  const timeKillerScreen = new TimeKillerScreen(root("time-killer-root"), goHome);
  const privacyScreen = new PrivacyPolicyScreen(root("privacy-root"), goHome);
  const aboutScreen = new AboutScreen(root("about-root"), goHome);
  const rosterScreen: RosterScreen = new RosterScreen(root("roster-root"), players.filter((p) => p.active !== false), {
    onBack: goHome,
    onOpenPlayer: (player, lines) => open(() => playerScreen.show(player, lines), { tab: "roster", reshowOnLang: true }),
    onCompare: () => open(() => compareScreen.show(), { tab: "roster", reshowOnLang: true }),
  });
  const playerScreen: PlayerScreen = new PlayerScreen(root("player-root"), {
    onBack: () => navTo.roster(),
    onOpenGame: (gameId) => {
      const game = games.find((g) => g.id === gameId);
      if (game) open(() => predictionScreen.show(game), { tab: null, flow: true });
    },
    onCompare: (player) => open(() => compareScreen.show(player), { tab: "roster", reshowOnLang: true }),
  });
  const compareScreen: CompareScreen = new CompareScreen(root("compare-root"), players.filter((p) => p.active !== false), () => navTo.roster());
  const euroCupScreen = new EuroCupScreen(root("eurocup-root"), () => navTo.home());
  const myChallengesScreen = new MyChallengesScreen(root("my-challenges-root"), goHome);

  const sportsHomeScreen = new SportsHomeScreen(
    root("sports-home-root"),
    goHome,
    (sportId) => open(() => leaguesScreen.show(sportId), { tab: null }),
  );
  const leaguesScreen = new LeaguesScreen(
    root("sports-leagues-root"),
    () => open(() => sportsHomeScreen.show(), { tab: null }),
    (sportId, leagueId) => open(() => teamsScreen.show(sportId, leagueId), { tab: null }),
  );
  const teamsScreen = new TeamsScreen(
    root("sports-teams-root"),
    games,
    (sportId) => open(() => leaguesScreen.show(sportId), { tab: null }),
    (teamId, sportId, leagueId) =>
      open(() => teamPageScreen.show(teamId, sportId, leagueId), { tab: null }),
  );
  const teamPageScreen = new TeamPageScreen(
    root("sports-team-page-root"),
    games,
    (sportId, leagueId) => open(() => teamsScreen.show(sportId, leagueId), { tab: null }),
  );

  const leaguesHub = new LeaguesHubScreen(root("leagues-hub-root"), {
    onBack: goHome,
    onOpenLeague: (league) =>
      open(() => leaderboardScreen.showLeague(league.id), { tab: "more", reshowOnLang: true }),
    onCreateLeague: () => createLeagueModal?.show(),
    onOpenMyChallenges: () => navTo.myChallenges(),
    onSignIn: signIn,
  });
  leaguesHubRef = leaguesHub;

  const homeScreen = new HomeScreen(homeRootEl, games, {
    onEnterGame: (game) => open(() => predictionScreen.show(game), { tab: null, flow: true }),
    onOpenLeaderboard: () => navTo.leaderboard(),
    onOpenLeagues: () => navTo.leagues(),
    onInstallClick: () => installPrompt.showManual(),
    onOpenPrivacy: () => navTo.privacy(),
    onOpenAbout: () => navTo.about(),
    onChallengeGame: (game) =>
      createChallengeModal.show(game.id, () =>
        homeScreenRef?.refreshChallengeEligibility(),
      ),
    onSignIn: signIn,
  });
  homeScreenRef = homeScreen;

  screens.push(
    homeScreen,
    predictionScreen,
    leaderboardScreen,
    adminScreen,
    scoringInfoScreen,
    timeKillerScreen,
    privacyScreen,
    aboutScreen,
    rosterScreen,
    euroCupScreen,
    playerScreen,
    compareScreen,
    myChallengesScreen,
    sportsHomeScreen,
    leaguesScreen,
    teamsScreen,
    teamPageScreen,
    leaguesHub,
  );

  Object.assign(navTo, {
    home: () => open(() => homeScreen.show(), { tab: "home" }),
    roster: () => open(() => rosterScreen.show(), { tab: "roster", reshowOnLang: true }),
    leaderboard: () => open(() => leaderboardScreen.show(), { tab: "leaderboard", reshowOnLang: true }),
    leagues: () => open(() => leaguesHub.show(), { tab: "more" }),
    scoring: () => open(() => scoringInfoScreen.show(), { tab: "more", reshowOnLang: true }),
    timeKiller: () => open(() => timeKillerScreen.show(), { tab: "more", reshowOnLang: true }),
    eurocup: () => open(() => euroCupScreen.show(), { tab: "eurocup", reshowOnLang: true }),
    sports: () => open(() => sportsHomeScreen.show(), { tab: "more" }),
    myChallenges: () => open(() => myChallengesScreen.show(), { tab: "more", reshowOnLang: true }),
    admin: () => open(() => adminScreen.show(), { tab: "more" }),
    about: () => open(() => aboutScreen.show(), { tab: "more", reshowOnLang: true }),
    privacy: () => open(() => privacyScreen.show(), { tab: "more", reshowOnLang: true }),
  });

  homeRootEl.innerHTML = "";
  // Read before navTo.home(), which clears any ?game= from the address bar.
  const urlParams = new URLSearchParams(window.location.search);
  const deepGame = games.find((g) => g.id === urlParams.get("game"));
  await refreshMyPredictions();
  await refreshMyLeagues();
  if (!earlyScoring) navTo.home(); // the scoring link is already on screen

  if (deepGame) open(() => predictionScreen.show(deepGame), { tab: null, flow: true });
  // ?page=roster | ?page=compare | ?player=<id>
  const deepPlayer = players.find((p) => p.id === urlParams.get("player"));
  if (deepPlayer) {
    loadPlayerGames(getPlayerGames)
      .then((lines) =>
        open(
          () => playerScreen.show(deepPlayer, lines.filter((l) => l.playerId === deepPlayer.id)),
          { tab: "roster", reshowOnLang: true },
        ),
      )
      .catch((err) => console.warn("Could not open the player page:", err));
  } else if (urlParams.get("page") === "roster") navTo.roster();
  else if (urlParams.get("page") === "eurocup") {
    if (urlParams.get("view") === "odds") euroCupScreen.setView("odds");
    navTo.eurocup();
  }
  else if (urlParams.get("page") === "compare") open(() => compareScreen.show(), { tab: "roster", reshowOnLang: true });
  const pair = (urlParams.get("compare") ?? "").split(",").map((id) => players.find((p) => p.id === id));
  if (pair[0] && pair[1]) open(() => compareScreen.show(pair[0], pair[1]), { tab: "roster", reshowOnLang: true });
  const joinCode = urlParams.get("league");
  const challengeId = urlParams.get("challenge");
  // Invite params are one-shot: drop them so a reload or re-login doesn't re-open the prompt.
  if (joinCode || challengeId) {
    urlParams.delete("league");
    urlParams.delete("challenge");
    const rest = urlParams.toString();
    history.replaceState(
      null,
      "",
      window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash,
    );
  }

  if (joinCode) {
    joinLeaguePrompt.show(joinCode, () => refreshMyLeagues());
  }

  if (challengeId) {
    joinChallengePrompt.show(challengeId, () =>
      homeScreenRef?.refreshChallengeEligibility(),
    );
  }
}

bootstrap();
