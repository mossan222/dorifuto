// Wires the online ranking to the game (SPEC 15): the service (FirebaseBackend / ?online=mock), the start-up
// connection (TITLE + ONLINE_PRELOAD_DELAY at an idle moment), the RESULT ONLINE line, the ranking overlay
// (COURSE_SELECT 🏆 / L, RESULT L), the name dialog and the settings name row; room races (SPEC 16): the
// ONLINE_MENU / LOBBY states, TITLE's ONLINE button and ?room=NNNN. Loaded by main.ts with a dynamic
// import only when online is on, so an offline build carries none of this. v1.4 (SPEC 15.11): the online
// #1's ghost for solo runs (Game.refreshTopGhost → TopGhostService.fetch) and its upload after an own #1.
import { ONLINE } from '../config/online';
import type { Game } from '../core/Game';
import { COURSES } from '../courses';
import { NameDialog } from '../ui/NameDialog';
import { RankingPanel } from '../ui/RankingPanel';
import { onlineLineHtml } from '../ui/ResultScreen';
import { VERSION_LABEL } from '../pwa/version';
import type { Backend } from './backend/Backend';
import type { MemoryBackend } from './backend/MemoryBackend';
import { readFirebaseEnv, type OnlineMode } from './env';
import { OnlineService } from './OnlineService';
import { OnlineStore } from './OnlineStore';
import { defaultName, NAME_ERROR_TEXT, nameCooldownLeft, normalizeName, saveName } from './PlayerName';
import { courseBoardKey } from './ranking/boardKey';
import { rankFlagsFromParams, type RankFlags } from './ranking/eligibility';
import { RankingService, type ResultOnlineView } from './ranking/Ranking';
import { TopGhostService } from './ranking/topGhost';
import { SERVER_TIMESTAMP } from './backend/Backend';
import { createLobbyState } from '../states/LobbyState';
import { createMpResultState } from '../states/MpResultState';
import { createOnlineMenuState } from '../states/OnlineMenuState';
import { MpController } from './mp/MpController';
import { isRoomCode } from './mp/RoomCode';

export interface OnlineSetupOptions {
  mode: Exclude<OnlineMode, 'off'>;
  params: URLSearchParams;
  debug: boolean;
}

/**
 * Download, parse and evaluate the backend chunk (Firebase SDK) now — main.ts calls this during the
 * loading screen — so the later connect (TITLE + ONLINE_PRELOAD_DELAY) only initializes. Never rejects.
 */
export function prefetchBackend(mode: Exclude<OnlineMode, 'off'>): Promise<void> {
  const p = mode === 'mock' ? import('./mock') : import('./backend/FirebaseBackend');
  return p.then(
    () => {},
    (e: unknown) => console.warn('[online] backend prefetch failed', e),
  );
}

export function setupOnline(game: Game, ui: HTMLElement, opts: OnlineSetupOptions): void {
  const log = opts.debug || import.meta.env.DEV ? (msg: string, e?: unknown) => console.debug(`[online] ${msg}`, e ?? '') : () => {};
  let mock: MemoryBackend | null = null;
  const load = async (): Promise<Backend> => {
    if (opts.mode === 'mock') {
      const m = await import('./mock');
      mock = m.createMockBackend(COURSES);
      return mock;
    }
    const cfg = readFirebaseEnv(import.meta.env);
    if (!cfg) throw new Error('firebase env missing');
    const m = await import('./backend/FirebaseBackend');
    return new m.FirebaseBackend(cfg);
  };
  const online = new OnlineService({ load, isNetworkOnline: () => navigator.onLine !== false, log });
  const store = new OnlineStore();
  const ranking = new RankingService(online, store, COURSES, VERSION_LABEL, log);
  const topGhosts = new TopGhostService(online, store, log);
  const urlFlags = rankFlagsFromParams(opts.params);
  const flags = (): RankFlags => ({ ...urlFlags, tuningDirty: game.tuningDirty, debugTools: game.debugToolsUsed });

  // ---- connection ----
  window.addEventListener('online', () => {
    mock?.setConnected(true);
    online.networkChanged(true);
  });
  window.addEventListener('offline', () => {
    mock?.setConnected(false);
    online.networkChanged(false);
  });
  let playerSynced = false;
  online.onStatus((s) => {
    log(`status ${s}`);
    if (game.fsm.current === 'onlineMenu') mp.renderMenu();
    if (s !== 'online' || playerSynced || !store.get().name) return;
    playerSynced = true; // /v1/players once per session (the name may have been set offline)
    void online.run((b) => b.set(`/v1/players/${online.uid}`, { name: store.get().name, updatedAt: SERVER_TIMESTAMP }));
  });
  let preloaded = false;
  const preload = () => {
    if (preloaded) return;
    preloaded = true;
    setTimeout(() => {
      const go = () => void online.connect();
      if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 2000 });
      else go();
    }, ONLINE.ONLINE_PRELOAD_DELAY);
  };

  // ---- UI ----
  const nameDialog = new NameDialog(ui);
  const panel = new RankingPanel(ui, {
    courseNames: COURSES.map((c) => c.name),
    load: (i, mode, force) => ranking.client.board(courseBoardKey(COURSES[i]), mode, force),
    hasName: () => store.get().name !== null,
    myName: () => store.get().name,
    registerName: () => askName(store.get().name !== null),
    retry: async () => {
      await online.retryNow();
    },
    // v1.8 (docs/SPEC_REPLAY_AND_PHOTO.md 2.1): the #1's run (HDAZ, own included) as a position replay
    watchTop: async (i, mode) => {
      const c = COURSES[i];
      const g = await topGhosts.fetch(courseBoardKey(c), mode, { courseId: c.id, courseVersion: c.version }, true);
      if (!g || !panel.open || !game.replay.canOpen()) return false;
      panel.close();
      return game.openTopReplay(i, mode, { name: g.name, timeMs: g.timeMs, player: g.player });
    },
  });
  game.overlays.push(nameDialog, panel); // the dialog first: it opens over the ranking

  let lastView: ResultOnlineView | null = null;
  const showLine = (v: ResultOnlineView | null) => {
    lastView = v;
    if (game.fsm.current !== 'result') return;
    game.resultScreen.setShareRank(v?.kind === 'ranked' ? v.rank : null);
    if (!v) game.resultScreen.setOnline(null);
    else game.resultScreen.setOnline(onlineLineHtml(v), `is-${v.kind}`);
  };

  const refreshName = () => {
    game.settingsMenu.setPlayerName(store.get().name, () => askName(store.get().name !== null));
    game.resultScreen.setPlayerName(store.get().name); // share image / text
  };

  function askName(change: boolean): void {
    if (nameDialog.open) return;
    store.mutate((d) => (d.namePrompted = true));
    const cur = store.get().name;
    nameDialog.show(
      cur ?? defaultName(),
      {
        submit: async (raw) => {
          const c = normalizeName(raw);
          if (!c.ok) return NAME_ERROR_TEXT[c.error];
          if (c.name === store.get().name) return null;
          const d = store.get();
          const left = nameCooldownLeft(d.name !== null, d.nameChangedAt, Date.now());
          if (left > 0) return `あと ${Math.ceil(left / 1000)} 秒で変更できます`;
          const r = await saveName(online, store, c.name, ranking.boardKeys);
          playerSynced = r.ok;
          topGhosts.clear(); // the next #1 ghost tag reads the new name
          log(`name saved (${r.ok ? 'online' : r.reason})`);
          refreshName();
          panel.refresh(true);
          if (game.fsm.current === 'onlineMenu') mp.renderMenu();
          if (game.fsm.current === 'result') resultShown(); // the ONLINE line with the name
          else void ranking.queue.flush();
          return null;
        },
        dismiss: () => {
          panel.refresh();
          if (game.fsm.current === 'onlineMenu') mp.renderMenu();
        },
      },
      change,
    );
  }

  function openRanking(courseIndex: number, mode: typeof game.mode): void {
    if (panel.open) return;
    panel.show(courseIndex, mode);
    const askFromResult = game.fsm.current === 'result' && lastView?.kind === 'noName';
    if (!store.get().name && (!store.get().namePrompted || askFromResult)) askName(false);
  }

  function resultShown(): void {
    const run = game.lastRun;
    showLine(null);
    if (!run || run.outcome !== 'goal') return;
    const course = COURSES[run.courseIndex];
    void ranking.onRunFinished(
      { course, mode: run.mode, outcome: run.outcome, timeMs: run.timeMs, splitsMs: run.splitsMs, input: run.input },
      flags(),
      (v) => {
        showLine(v);
        // v1.4 (SPEC 15.11): the own record is the #1 → offer the own PB ghost as the board's #1 ghost
        if (v.kind === 'ranked' && v.rank === '1' && v.bestMs !== null) {
          const board = courseBoardKey(course);
          const meta = { courseId: course.id, courseVersion: course.version };
          void topGhosts.offer(board, run.mode, v.bestMs, game.pbGhostData(course, run.mode), meta).then((r) => log(`top ghost offer: ${r}`));
        }
        // the first ranked goal asks for the name once (SPEC 15.4)
        if (v.kind === 'noName' && !store.get().namePrompted && game.fsm.current === 'result') askName(false);
      },
    );
  }

  // ---- room races (SPEC 16) ----
  const mockN = (key: string, max: number) => {
    const v = Number(opts.params.get(key));
    return Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0;
  };
  const mp = new MpController({
    game,
    ui,
    online,
    store,
    courses: COURSES,
    appVersion: VERSION_LABEL,
    debug: opts.debug,
    askName: () => askName(store.get().name !== null),
    mock:
      opts.mode === 'mock'
        ? { db: () => mock?.db ?? null, self: () => mock, bots: mockN('mockbots', 3), join: mockN('mockjoin', 3), rooms: mockN('mockrooms', 6) }
        : null,
    // a room race goal is ranked like a solo run, flagged mp (SPEC 16.9)
    rankGoal: (onView) => {
      const run = game.lastRun;
      if (!run || run.outcome !== 'goal') return;
      const course = COURSES[run.courseIndex];
      void ranking.onRunFinished(
        { course, mode: run.mode, outcome: run.outcome, timeMs: run.timeMs, splitsMs: run.splitsMs, input: run.input, mp: true },
        flags(),
        (v) => onView(onlineLineHtml(v), `is-${v.kind}`),
      );
    },
    log,
  });
  game.fsm.add(createOnlineMenuState(mp)).add(createLobbyState(mp)).add(createMpResultState(mp));
  const openOnlineMenu = () => mp.openMenu();
  game.titleScreen.setOnline(openOnlineMenu);
  // ?room=NNNN (SPEC 16.2): after the title, ONLINE_MENU with the code filled in and a join attempt
  const roomParam = opts.params.get('room');
  let roomPending = roomParam !== null && isRoomCode(roomParam) ? roomParam : null;

  game.online = {
    openRanking,
    resultShown,
    openOnlineMenu,
    topGhost: async (course, mode) => {
      const g = await topGhosts.fetch(courseBoardKey(course), mode, { courseId: course.id, courseVersion: course.version });
      return g ? { name: g.name, player: g.player } : null;
    },
  };
  game.refreshTopGhost(); // the run already on screen (?course=N starts before the online layer loads)
  game.courseSelect.setRanking((i) => openRanking(i, game.mode));
  game.resultScreen.setRanking(() => openRanking(game.courseIndex, game.result.mode));
  // RESULT `名前を登録して送信`: the dialog's submit re-runs resultShown(), which sends this run
  game.resultScreen.setRegister(() => {
    if (game.fsm.current === 'result' && !store.get().name) askName(false);
  });
  refreshName();

  // TITLE + ONLINE_PRELOAD_DELAY → connect (SPEC 15.1); menus close the overlays when a run starts
  const prev = game.fsm.onEnter;
  const onState = (st: string) => {
    if (st === 'title') {
      preload();
      if (roomPending) {
        const code = roomPending;
        roomPending = null;
        queueMicrotask(() => mp.openMenu(code));
      }
    }
    if (st === 'ready' || st === 'playing' || st === 'lobby' || st === 'mpResult') {
      panel.close();
      nameDialog.close();
    }
  };
  game.fsm.onEnter = (st) => {
    prev?.(st);
    onState(st);
  };
  if (game.fsm.current) onState(game.fsm.current);
  if (game.fsm.current === 'result') resultShown();

  if (opts.debug || opts.mode === 'mock') {
    // console checks (TASKS 6-21: rule rejections, offline queue)
    (window as unknown as { __online: unknown }).__online = { online, store, ranking, mp, get backend() { return mock; } };
  }
}
