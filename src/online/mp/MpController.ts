// Room races glue (SPEC 16.2 / 16.4 / 16.9 / 16.10 / 16.15): the ONLINE_MENU, LOBBY and MP_RESULT screens,
// creating / joining a room and the quick match, keeping the connection while in it, the host's work
// (auto start, index heartbeat, the end of a race), starting each round (MpSession → Game.startMpRace), the
// room result and the rematch, leaving (with the reason on ONLINE_MENU), the ?online=mock world (bots,
// &mockrooms, &mockjoin) and the ?debug=1 panel. Loaded with the online chunk.
import { MP } from '../../config/mp';
import type { Game } from '../../core/Game';
import type { CourseDef } from '../../courses/CourseTypes';
import { otherMode, type GameMode } from '../../gameplay/GameMode';
import { LobbyScreen, type LobbyView } from '../../ui/LobbyScreen';
import { MpDebugPanel, type MpDebugIndexRow } from '../../ui/MpDebugPanel';
import { MpHud } from '../../ui/MpHud';
import { MpResultScreen } from '../../ui/MpResultScreen';
import { ONLINE_MENU_ITEMS, OnlineMenu, type OnlineMenuItem } from '../../ui/OnlineMenu';
import type { MemoryBackend, MemoryDb } from '../backend/MemoryBackend';
import type { OnlineService } from '../OnlineService';
import type { OnlineStore } from '../OnlineStore';
import { LOBBIES_PATH, type LobbyEntry } from './LobbyIndex';
import type { MockBots } from './MockBots';
import { MpSession, type MpRaceSummary } from './MpSession';
import { MpViews } from './MpViews';
import { joinBusierRoom, quickMatch } from './QuickMatch';
import { ROOM_ERROR_TEXT, Room, type RoomEnv, type RoomVisibility, type StartBlock } from './Room';
import { isRoomCode } from './RoomCode';

export interface MpControllerDeps {
  game: Game;
  ui: HTMLElement;
  online: OnlineService;
  store: OnlineStore;
  courses: readonly CourseDef[];
  appVersion: string;
  debug: boolean;
  /** Open the name dialog (the name is required for room races, SPEC 15.4). */
  askName(): void;
  /** ?online=mock: the shared database, the own mock client, &mockbots / &mockjoin / &mockrooms. */
  mock: { db: () => MemoryDb | null; self: () => MemoryBackend | null; bots: number; join: number; rooms: number } | null;
  /** Rank the own goal of a room race like a solo run (SPEC 16.9, mp: true); onView gets the ONLINE line. */
  rankGoal?(onView: (html: string, cls: string) => void): void;
  log: (msg: string) => void;
}

const START_BLOCK_TEXT: Record<Exclude<StartBlock, null>, string> = {
  notHost: '',
  phase: '',
  players: `${MP.MP_MIN_PLAYERS} 人以上で開始できます`,
  ready: '全員の READY を待っています',
};

export class MpController {
  readonly menu: OnlineMenu;
  readonly lobby: LobbyScreen;
  readonly result: MpResultScreen;
  room: Room | null = null;
  session: MpSession | null = null;
  private bots: MockBots | null = null;
  private mockReady: Promise<void> | null = null;
  private mockStop: (() => void) | null = null;
  private netOff = false;
  private release: (() => void) | null = null;
  // ONLINE_MENU state
  selected: OnlineMenuItem = 'quick';
  visibility: RoomVisibility = 'private';
  code = '';
  private status: string | null = null;
  private statusError = false;
  busy = false;
  /** A quick match search is running (Esc cancels it). */
  searching = false;
  private qmCancel = false;
  private lobbyStatus: string | null = null;
  private lastRound = 0;
  private leaving = false;
  /** The room came from a quick match: a lone host rescans for a busier one (SPEC 16.15). */
  private quickRoom = false;
  private lastRescan = 0;
  private moving = false;
  // MP_RESULT
  private summary: MpRaceSummary | null = null;
  private resultInfo = { courseName: '', mode: 'survival' as GameMode, code: '' };
  private newRecord = false;
  private markedRound = -1;
  // ?debug=1
  private panel: MpDebugPanel | null = null;
  private indexRows: Array<[string, LobbyEntry]> = [];
  private unsubIndex: (() => void) | null = null;

  constructor(private readonly d: MpControllerDeps) {
    this.menu = new OnlineMenu(d.ui, {
      pick: (i) => this.pick(i),
      toggleVisibility: () => this.toggleVisibility(),
      digit: (k) => this.digit(k),
      backspace: () => this.backspace(),
      changeName: () => d.askName(),
      cancel: () => this.cancelSearch(),
    });
    this.lobby = new LobbyScreen(d.ui, {
      ready: () => this.toggleReady(),
      start: () => void this.start(),
      leave: () => void this.leave(),
      share: () => void this.share(),
      course: (k) => this.changeCourse(k),
      mode: () => this.changeMode(),
      bosozoku: () => this.changeBosozoku(),
      visibility: () => this.changeVisibility(),
    });
    this.result = new MpResultScreen(d.ui, {
      rematch: () => this.rematch(),
      lobby: () => this.backToLobby(),
      leave: () => void this.leave(),
    });
  }

  private get game(): Game {
    return this.d.game;
  }

  get minPlayers(): number {
    return this.d.debug ? 1 : MP.MP_MIN_PLAYERS;
  }

  private env(): RoomEnv {
    return {
      appVersion: this.d.appVersion,
      courseVersion: (id) => this.d.courses.find((c) => c.id === id)?.version ?? null,
      log: this.d.log,
      skinId: this.d.game.skinId, // v1.5: synced to players/$uid/skinId
    };
  }

  // ---------------------------------------------------------------- ONLINE_MENU

  /** TITLE → ONLINE_MENU (?room=NNNN: the code filled in and the join tried at once). */
  openMenu(code?: string): void {
    this.status = null;
    this.statusError = false;
    if (code && isRoomCode(code)) {
      this.code = code;
      this.selected = 'join';
    }
    this.game.fsm.change('onlineMenu');
    if (!this.d.store.get().name) this.d.askName();
    else if (code && isRoomCode(code)) void this.join(code);
    else void this.d.online.connect().then(() => this.renderMenu());
  }

  renderMenu(): void {
    const unavailable = this.unavailableText();
    this.menu.render({
      selected: this.selected,
      visibility: this.visibility,
      code: this.code,
      name: this.d.store.get().name,
      status: this.status ?? unavailable,
      error: this.statusError || (this.status === null && unavailable !== null),
      busy: this.busy,
      quickEnabled: true,
      searching: this.searching,
    });
  }

  private unavailableText(): string | null {
    const s = this.d.online.status;
    if (s === 'disabled') return ROOM_ERROR_TEXT.disabled;
    if (s === 'offline') return ROOM_ERROR_TEXT.offline;
    if (s === 'error') return ROOM_ERROR_TEXT.error;
    if (s === 'connecting') return '接続中…';
    return null;
  }

  private setStatus(text: string | null, error = false): void {
    this.status = text;
    this.statusError = error;
    if (this.game.fsm.current === 'onlineMenu') this.renderMenu();
    else if (this.game.fsm.current === 'lobby') {
      this.lobbyStatus = text;
      this.renderLobby();
    }
  }

  moveSelection(delta: -1 | 1): void {
    const items = ONLINE_MENU_ITEMS;
    const i = Math.max(0, items.indexOf(this.selected));
    this.selected = items[(i + delta + items.length) % items.length];
    this.renderMenu();
  }

  toggleVisibility(): void {
    this.visibility = this.visibility === 'public' ? 'private' : 'public';
    this.selected = 'create';
    this.renderMenu();
  }

  digit(k: string): void {
    this.selected = 'join';
    if (this.code.length < 4) this.code += k;
    this.status = null;
    this.renderMenu();
  }

  backspace(): void {
    this.selected = 'join';
    this.code = this.code.slice(0, -1);
    this.renderMenu();
  }

  pick(item: OnlineMenuItem): void {
    if (this.busy) return;
    this.selected = item;
    if (item === 'back') this.game.fsm.change('title');
    else if (item === 'quick') void this.quick();
    else if (item === 'create') void this.create();
    else if (isRoomCode(this.code)) void this.join(this.code);
    else this.setStatus('4 桁のルームコードを入力してください', true);
  }

  /** Signed in and named, or the reason why not. */
  private async ready(): Promise<{ uid: string; name: string; b: NonNullable<ReturnType<OnlineService['signedInBackend']>> } | null> {
    const name = this.d.store.get().name;
    if (!name) {
      this.setStatus('名前を登録してください', true);
      this.d.askName();
      return null;
    }
    this.setStatus('接続中…');
    const on = await this.d.online.connect();
    const b = this.d.online.signedInBackend();
    if (!on || !b || !this.d.online.uid) {
      this.setStatus(this.unavailableText() ?? ROOM_ERROR_TEXT.offline, true);
      return null;
    }
    await this.ensureMock();
    this.watchIndex();
    return { uid: this.d.online.uid, name, b };
  }

  /** Quick match (SPEC 16.15): join a public room READY, or make one and wait in it. */
  async quick(): Promise<void> {
    this.busy = true;
    this.searching = true;
    this.qmCancel = false;
    try {
      const me = await this.ready();
      if (!me) return;
      if (this.qmCancel) {
        this.setStatus(null);
        return;
      }
      this.setStatus('対戦相手を探しています…');
      const g = this.game;
      const r = await quickMatch({
        b: me.b,
        uid: me.uid,
        name: me.name,
        env: this.env(),
        settings: () => ({ course: g.course.id, courseVersion: g.course.version, mode: g.mode, bosozoku: 'auto' }),
        cancelled: () => this.qmCancel,
      });
      if (!r.ok) {
        if (r.reason === 'cancelled') this.setStatus(null);
        else this.setStatus(`クイックマッチに失敗しました（${ROOM_ERROR_TEXT[r.reason]}）。もう一度お試しください`, true);
        return;
      }
      this.searching = false;
      this.d.log(r.created ? `quick match: created public room ${r.room.code}` : `quick match: joined ${r.room.code}`);
      this.enterRoom(r.room, true);
      if (r.created) this.spawnJoiners(r.room.code);
    } finally {
      this.busy = false;
      this.searching = false;
      if (this.game.fsm.current === 'onlineMenu') this.renderMenu();
    }
  }

  cancelSearch(): void {
    if (!this.searching) return;
    this.qmCancel = true;
    this.setStatus('キャンセルしています…');
  }

  async create(): Promise<void> {
    this.busy = true;
    try {
      const me = await this.ready();
      if (!me) return;
      this.setStatus('ルームを作成中…');
      const g = this.game;
      const course = g.course;
      const r = await Room.create(me.b, me.uid, me.name, { course: course.id, courseVersion: course.version, mode: g.mode, bosozoku: 'auto', visibility: this.visibility }, this.env());
      if (!r.ok) {
        this.setStatus(ROOM_ERROR_TEXT[r.reason], true);
        return;
      }
      this.enterRoom(r.room);
      const n = this.d.mock?.bots ?? 0;
      if (this.bots && n > 0) this.bots.spawn(r.room.code, n);
      if (r.room.meta.visibility === 'public') this.spawnJoiners(r.room.code);
    } finally {
      this.busy = false;
      if (this.game.fsm.current === 'onlineMenu') this.renderMenu();
    }
  }

  async join(code: string): Promise<void> {
    this.busy = true;
    try {
      const me = await this.ready();
      if (!me) return;
      this.setStatus(`ルーム ${code} に参加中…`);
      const r = await Room.join(me.b, me.uid, me.name, code, this.env());
      if (!r.ok) {
        this.setStatus(ROOM_ERROR_TEXT[r.reason], true);
        if (r.reason === 'version') this.checkUpdate();
        return;
      }
      this.enterRoom(r.room);
    } finally {
      this.busy = false;
      if (this.game.fsm.current === 'onlineMenu') this.renderMenu();
    }
  }

  /** A room of another version: look for the new app now (SPEC 16.3 → the 14.6 update toast). */
  private checkUpdate(): void {
    try {
      void navigator.serviceWorker
        ?.getRegistration()
        .then((r) => r?.update())
        .catch(() => {});
    } catch {
      // no service worker
    }
  }

  private enterRoom(room: Room, quick = false): void {
    this.room = room;
    this.release?.();
    this.release = this.d.online.keepAlive(); // no idle disconnect while in a room (SPEC 15.3)
    this.lastRound = room.meta.round;
    this.lobbyStatus = null;
    this.status = null;
    this.quickRoom = quick;
    this.lastRescan = Date.now();
    this.summary = null;
    room.onChange = () => {
      if (this.game.fsm.current === 'lobby') this.renderLobby();
    };
    this.game.fsm.change('lobby');
  }

  // ---------------------------------------------------------------- ?online=mock / ?debug=1

  private ensureMock(): Promise<void> {
    const m = this.d.mock;
    const db = m?.db();
    if (!m || !db) return Promise.resolve();
    this.mockReady ??= (async () => {
      // the mock world stays out of the production chunk
      const [{ MockBots, seedMockRooms }, { ONLINE_RULES }] = await Promise.all([import('./MockBots'), import('../backend/roomRules')]);
      this.bots = new MockBots(db, this.d.courses, this.env(), ONLINE_RULES);
      if (m.rooms > 0) this.mockStop = await seedMockRooms(this.bots, m.rooms, this.d.courses);
    })();
    return this.mockReady;
  }

  /** &mockjoin=N: bots come into the own public room (SPEC 16.13). */
  private spawnJoiners(code: string): void {
    const n = this.d.mock?.join ?? 0;
    if (this.bots && n > 0) this.bots.spawn(code, n, MP.MOCK_JOIN_DELAY, MP.MOCK_JOIN_GAP);
  }

  private watchIndex(): void {
    if (!this.d.debug || this.unsubIndex) return;
    const b = this.d.online.signedInBackend();
    if (!b) return;
    this.panel = new MpDebugPanel(this.d.ui, {
      dropBot: this.d.mock ? () => this.d.log(`dropped ${this.bots?.drop(this.room?.code ?? null) ?? 'no bot'}`) : undefined,
      toggleNet: this.d.mock
        ? () => {
            this.netOff = !this.netOff;
            this.d.mock?.self()?.setConnected(!this.netOff);
          }
        : undefined,
    });
    this.unsubIndex = b.subscribe<Record<string, LobbyEntry>>(LOBBIES_PATH, (v) => {
      this.indexRows = v && typeof v === 'object' ? Object.entries(v) : [];
      this.debugTick();
    });
  }

  private debugTick(): void {
    if (!this.panel) return;
    const st = this.game.fsm.current;
    if (st !== 'onlineMenu' && st !== 'lobby' && st !== 'mpResult') {
      this.panel.hide();
      return;
    }
    const b = this.d.online.signedInBackend();
    const now = b ? b.serverNow() : Date.now();
    const rows: MpDebugIndexRow[] = this.indexRows.map(([code, e]) => ({ code, count: e.count, course: e.course, mode: e.mode, ageS: Math.round((now - e.updatedAt) / 1000) }));
    const r = this.room;
    const info = r
      ? `room ${r.code} ${r.phase} ${r.meta.visibility} ${r.isHost ? 'HOST' : 'guest'} seats ${r.seatCount()} round ${r.meta.round}${r.offlineSince !== null ? ' OFFLINE' : ''}${this.netOff ? ' (net off)' : ''}`
      : `no room${this.netOff ? ' (net off)' : ''}`;
    this.panel.render(info, rows);
  }

  // ---------------------------------------------------------------- LOBBY

  courseIndex(id: string): number {
    return this.d.courses.findIndex((c) => c.id === id);
  }

  /** LOBBY, every frame: follow the host's course, the host's work, start a round, notice a closed room. */
  lobbyTick(): void {
    const room = this.room;
    if (!room || this.leaving) return;
    if (room.closed) {
      void this.leave('ルームが閉じられました');
      return;
    }
    const m = room.meta;
    const idx = this.courseIndex(m.course);
    if (idx >= 0 && idx !== this.game.courseIndex) this.game.showCourse(idx);
    if (m.state === 'countdown' && m.round > this.lastRound && m.startAt !== undefined) {
      this.startRace();
      return;
    }
    const now = Date.now();
    room.hostTick(now, this.minPlayers);
    this.rescan(now);
    this.renderLobby();
    this.debugTick();
  }

  /** The lone host of a quick-match room moves to a busier public room (SPEC 16.15 step 5). */
  private rescan(now: number): void {
    const room = this.room;
    if (!room || !this.quickRoom || this.moving || !room.isHost || room.phase !== 'lobby' || room.meta.visibility !== 'public') return;
    if (room.connectedUids().length !== 1 || now - this.lastRescan < MP.QM_RESCAN) return;
    const b = this.d.online.signedInBackend();
    const name = this.d.store.get().name;
    if (!b || !name || !this.d.online.uid) return;
    this.lastRescan = now;
    this.moving = true;
    void joinBusierRoom({ b, uid: this.d.online.uid, name, env: this.env() }, room.code).then(async (moved) => {
      this.moving = false;
      if (!moved) return;
      if (this.room !== room || room.connectedUids().length !== 1 || this.game.fsm.current !== 'lobby') {
        void moved.leave(); // someone came in meanwhile: stay
        return;
      }
      this.d.log(`quick match: moved from ${room.code} to ${moved.code}`);
      this.enterRoom(moved, true);
      await this.bots?.leaveRoom(room.code);
      await room.leave(); // closes the lone room and removes its index entry
    });
  }

  private startRace(): void {
    const room = this.room!;
    const m = room.meta;
    const idx = this.courseIndex(m.course);
    if (idx < 0) {
      void this.leave(ROOM_ERROR_TEXT.version);
      return;
    }
    this.lastRound = m.round;
    this.summary = null;
    this.panel?.hide();
    const g = this.game;
    const course = this.d.courses[idx];
    const session = new MpSession({
      room,
      sim: () => g.sim,
      brake: () => g.driveInput.brake > 0 && !g.car.reverseEngaged,
      retired: () => g.mpRetired,
      retire: () => g.mpRetire(),
      timeLimit: course.timeLimit,
      startS: course.startS,
      views: new MpViews(g, this.d.ui, g.renderer.scene),
      hud: new MpHud(g.hud),
      onOver: (s, provisional) => this.raceOver(s, provisional),
      onLeave: () => void this.leave(),
      log: this.d.log,
    });
    this.session = session;
    this.d.log(`round ${m.round}: ${m.course} ${m.mode} seed ${m.trafficSeed}`);
    g.startMpRace(session, { courseIndex: idx, mode: m.mode, trafficSeed: m.trafficSeed, bosozoku: m.bosozoku });
  }

  /** The race is over and the own end was shown (SPEC 16.9): the room result (MP_RESULT). */
  private raceOver(s: MpSession, provisional: boolean): void {
    if (s !== this.session) return;
    const room = this.room;
    const g = this.game;
    this.summary = s.summary(provisional);
    this.newRecord = s.localOutcome === 'goal' && g.result.newRecord;
    this.resultInfo = { courseName: g.course.name, mode: g.mode, code: room?.code ?? '' };
    const goal = s.localOutcome === 'goal';
    this.endSession();
    if (!provisional && room) {
      if (room.isHost) {
        this.markedRound = room.meta.round;
        void room.markResults();
      }
      if (room.meta.state === 'lobby') {
        g.fsm.change('lobby'); // the host already went back
        return;
      }
    }
    g.fsm.change('mpResult');
    if (goal) {
      this.d.rankGoal?.((html, cls) => {
        if (g.fsm.current === 'mpResult') this.result.setOnline(html, cls);
      });
    }
  }

  private endSession(): void {
    this.session?.dispose();
    this.session = null;
    if (this.game.mpRace) this.game.endMpRace();
  }

  renderLobby(): void {
    const room = this.room;
    if (!room || this.game.fsm.current !== 'lobby') return;
    const m = room.meta;
    const block = room.startBlock(this.minPlayers);
    const left = room.autoStartLeft(Date.now(), this.minPlayers);
    const on = room.connectedUids().length;
    let status = this.lobbyStatus;
    if (!status && room.offlineSince !== null) status = '通信が切断されています… 再接続を待っています';
    if (!status && m.state !== 'lobby' && m.state !== 'closed') status = 'レース中です。終了をお待ちください';
    if (!status && left !== null && room.autoStartKind === 'public') status = `まもなく開始します… ${Math.ceil(left / 1000)}`;
    if (!status && m.visibility === 'public' && m.state === 'lobby' && on < MP.MP_MIN_PLAYERS) status = `対戦相手を探しています… ${room.seatCount()}/${MP.MP_MAX_PLAYERS}`;
    const v: LobbyView = {
      code: room.code,
      visibility: m.visibility,
      isHost: room.isHost,
      players: room.playerList().map((p) => ({ slot: p.slot, name: p.name, ready: p.ready, host: p.uid === m.hostUid, connected: p.connected !== false, me: p.uid === room.uid })),
      courseName: this.d.courses[this.courseIndex(m.course)]?.name ?? m.course,
      mode: m.mode,
      bosozoku: m.bosozoku,
      myReady: room.myReady,
      startBlock: room.isHost && block ? START_BLOCK_TEXT[block] || null : null,
      status,
    };
    this.lobby.render(v);
  }

  toggleReady(): void {
    const room = this.room;
    if (!room || room.isHost || room.phase !== 'lobby') return;
    void room.setReady(!room.myReady).then(() => this.renderLobby());
    this.renderLobby();
  }

  async start(): Promise<void> {
    const room = this.room;
    if (!room || !room.isHost) return;
    const block = room.startBlock(this.minPlayers);
    if (block) {
      this.lobbyStatus = START_BLOCK_TEXT[block] || null;
      this.renderLobby();
      return;
    }
    const r = await room.start(this.minPlayers);
    if (!r.ok) this.setStatus(r.reason === 'denied' ? '開始できませんでした' : ROOM_ERROR_TEXT[r.reason], true);
  }

  private settings(p: Parameters<Room['setSettings']>[0]): void {
    const room = this.room;
    if (!room?.isHost || room.phase !== 'lobby') return;
    this.lobbyStatus = null;
    void room.setSettings(p);
    this.renderLobby();
  }

  changeCourse(delta: -1 | 1): void {
    const room = this.room;
    if (!room) return;
    const n = this.d.courses.length;
    const c = this.d.courses[(((this.courseIndex(room.meta.course) + delta) % n) + n) % n];
    this.settings({ course: c.id, courseVersion: c.version });
  }

  changeMode(): void {
    if (this.room) this.settings({ mode: otherMode(this.room.meta.mode) });
  }

  changeBosozoku(): void {
    if (this.room) this.settings({ bosozoku: this.room.meta.bosozoku === 'auto' ? 'off' : 'auto' });
  }

  /** The badge: 公開 ⇄ 非公開 (the index follows, SPEC 16.15). */
  changeVisibility(): void {
    if (this.room) this.settings({ visibility: this.room.meta.visibility === 'public' ? 'private' : 'public' });
  }

  /** Web Share API, else copy `…/?room=1234` (SPEC 16.2). */
  async share(): Promise<void> {
    const room = this.room;
    if (!room) return;
    const u = new URL(location.href);
    u.search = '';
    if (this.d.mock) u.searchParams.set('online', 'mock');
    u.searchParams.set('room', room.code);
    const url = u.toString();
    const text = `HIGHWAY DRIFT ATTACK — ルーム ${room.code} で対戦しよう`;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: 'HIGHWAY DRIFT ATTACK', text, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      this.lobbyStatus = 'URL をコピーしました';
    } catch {
      this.lobbyStatus = `URL: ${url}`;
    }
    this.renderLobby();
  }

  // ---------------------------------------------------------------- MP_RESULT (SPEC 16.9)

  /** MP_RESULT entered. */
  showResult(): void {
    const sum = this.summary;
    if (!sum) return;
    this.result.show({ ...this.resultInfo, rows: sum.rows, newRecord: this.newRecord, provisional: sum.provisional });
    this.resultTick();
  }

  /** MP_RESULT, every frame: the next round / back to the lobby, the host's work, the READY count. */
  resultTick(): void {
    const room = this.room;
    if (!room || this.leaving) return;
    if (room.closed) {
      void this.leave('ルームが閉じられました');
      return;
    }
    const m = room.meta;
    const provisional = this.summary?.provisional ?? false;
    if (!provisional) {
      if (m.state === 'countdown' && m.round > this.lastRound && m.startAt !== undefined) {
        this.startRace();
        return;
      }
      if (m.state === 'lobby') {
        this.game.fsm.change('lobby');
        return;
      }
      if (room.isHost) {
        // a host that took over during the race ends it for the room
        if ((m.state === 'racing' || m.state === 'countdown') && this.markedRound !== m.round) {
          this.markedRound = m.round;
          void room.markResults();
        }
        room.hostTick(Date.now(), this.minPlayers);
      }
    }
    const on = room.playerList().filter((p) => p.connected !== false);
    const left = provisional ? null : room.autoStartLeft(Date.now(), this.minPlayers);
    this.result.live({
      ready: on.filter((p) => p.ready).length,
      total: on.length,
      myReady: room.myReady,
      isHost: room.isHost,
      autoLeft: left !== null && room.autoStartKind === 'rematch' ? left / 1000 : null,
      status: room.offlineSince !== null ? '通信が切断されています… 再接続を待っています' : null,
    });
    this.debugTick();
  }

  /** Enter on MP_RESULT: READY for the rematch; the host starts at once when everyone else is (SPEC 16.9). */
  rematch(): void {
    const room = this.room;
    if (!room) return;
    if (this.summary?.provisional) {
      void this.leave();
      return;
    }
    const ph = room.phase;
    if (ph !== 'results' && ph !== 'racing') return;
    if (!room.isHost) {
      void room.setReady(!room.myReady);
      return;
    }
    if (!room.myReady) void room.setReady(true);
    if (ph === 'results' && room.startBlock(this.minPlayers) === null) void room.start(this.minPlayers);
  }

  /** L on MP_RESULT (host): everyone back to the lobby (SPEC 16.9; a public room is listed again). */
  backToLobby(): void {
    const room = this.room;
    if (!room?.isHost || this.summary?.provisional) return;
    void room.toLobby().then((r) => {
      if (r.ok && this.room === room && this.game.fsm.current === 'mpResult') this.game.fsm.change('lobby');
    });
  }

  // ---------------------------------------------------------------- leave

  /** Leave the room (SPEC 16.9): our player and seat go; TITLE, or ONLINE_MENU with the reason. */
  async leave(message?: string): Promise<void> {
    if (this.leaving) return;
    this.leaving = true;
    const room = this.room;
    this.room = null;
    this.summary = null;
    this.endSession();
    if (this.game.fsm.current !== 'title') this.game.toTitle(); // the demo from the start of the course
    if (message) {
      this.d.log(message);
      this.status = message;
      this.statusError = true;
      this.game.fsm.change('onlineMenu');
    }
    try {
      if (room) await this.bots?.leaveRoom(room.code);
      await room?.leave();
    } finally {
      this.release?.();
      this.release = null;
      this.leaving = false;
    }
  }

  /** Stop the mock world (tests / page unload). */
  async dispose(): Promise<void> {
    this.mockStop?.();
    this.unsubIndex?.();
    await this.bots?.dispose();
  }
}
