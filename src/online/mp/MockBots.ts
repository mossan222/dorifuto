// ?online=mock bots (SPEC 16.13): bot players (BOT-1 …) in the same tab, each its own MemoryBackend
// client on the shared MemoryDb (latency / jitter / loss / clock error of the virtual server, the rules of
// database.rules.json) with its own RaceSim + Autopilot on the room's seed. They stay READY, race on the
// shared clock and send frames and results like a real client — one PC shows a 4-player race.
//   &mockbots=N   N bots join the room the player creates
//   &mockjoin=N   N bots join the player's public room, from MOCK_JOIN_DELAY on (quick match waiting)
//   &mockrooms=N  public rooms made up on the virtual server (seedMockRooms): a live one hosted by a bot
//                 (2 players), then full / racing / private / stale / other protocol (static data)
// A bot host does the host's work (index heartbeat, auto start, GO → racing, the end → results, rematch).
// Pure TS (no Three.js / DOM).
import { AP_CRUISE_FINISH } from '../../config/autopilot';
import { MP } from '../../config/mp';
import { FIXED_DT } from '../../config/tuning';
import type { CourseDef } from '../../courses/CourseTypes';
import { autopilot, type AutopilotTrafficCar } from '../../gameplay/Autopilot';
import { RaceSim } from '../../gameplay/RaceSim';
import type { DriveInput } from '../../physics/CarPhysics';
import { MemoryBackend, type MemoryDb, type MemoryRule } from '../backend/MemoryBackend';
import { boardKey } from '../ranking/boardKey';
import { FrameSender, simOutcome } from './FrameSender';
import { mpSteps, raceTime } from './RaceClock';
import { Room, type RoomEnv, type RoomSettings } from './Room';
import { raceOver } from './Standings';
import type { MpOutcome } from './StateCodec';

/** Options of the virtual network of one mock client (SPEC 16.13). */
export function mockNetOptions(rand: () => number = Math.random) {
  return {
    latencyMs: MP.MOCK_LATENCY,
    jitterMs: MP.MOCK_JITTER,
    lossRate: MP.MOCK_LOSS,
    clockSkew: Math.round((rand() * 2 - 1) * MP.MOCK_CLOCK_SKEW),
  };
}

class MockBot {
  room: Room | null = null;
  private sim: RaceSim | null = null;
  private readonly sims = new Map<string, RaceSim>();
  private readonly sender = new FrameSender();
  private readonly inp: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
  private readonly cars: AutopilotTrafficCar[] = [];
  private round = 0;
  private startAt = 0;
  private racers: string[] = [];
  private timeLimit = 0;
  private lastOutcome: MpOutcome = 'running';
  private started = false;
  private marked = 0;
  private dropped = false;

  constructor(
    readonly b: MemoryBackend,
    readonly name: string,
    private readonly courses: readonly CourseDef[],
    private readonly env: RoomEnv,
  ) {}

  private attach(room: Room): void {
    this.room = room;
    room.onChange = () => this.onRoom();
  }

  async join(code: string): Promise<boolean> {
    await this.b.init();
    const r = await Room.join(this.b, this.b.uid, this.name, code, this.env, { ready: true });
    if (!r.ok) {
      this.env.log?.(`${this.name} could not join ${code}: ${r.reason}`);
      return false;
    }
    this.attach(r.room);
    return true;
  }

  /** A room hosted by this bot (mockrooms). */
  async host(s: RoomSettings): Promise<string | null> {
    await this.b.init();
    const r = await Room.create(this.b, this.b.uid, this.name, s, this.env);
    if (!r.ok) {
      this.env.log?.(`${this.name} could not create a room: ${r.reason}`);
      return null;
    }
    this.attach(r.room);
    return r.room.code;
  }

  private onRoom(): void {
    const room = this.room;
    if (!room || this.dropped) return;
    const m = room.meta;
    // bots are always READY (in the lobby and for a rematch)
    if ((m.state === 'lobby' || m.state === 'results') && !room.myReady) void room.setReady(true);
    if (m.state === 'countdown' && m.round > this.round && m.startAt !== undefined) this.prepare();
  }

  private prepare(): void {
    const room = this.room!;
    const m = room.meta;
    const course = this.courses.find((c) => c.id === m.course);
    if (!course) return;
    let sim = this.sims.get(course.id);
    if (!sim) {
      sim = new RaceSim(course);
      this.sims.set(course.id, sim);
    }
    sim.mode = m.mode;
    sim.setTrafficPlan(m.trafficSeed, m.bosozoku);
    sim.reset();
    this.sim = sim;
    this.round = m.round;
    this.startAt = m.startAt!;
    this.racers = room.connectedUids();
    this.timeLimit = course.timeLimit;
    this.sender.reset();
    this.lastOutcome = 'running';
    this.started = false;
    room.clearState();
  }

  /** The host's work: index heartbeat / auto start (Room.hostTick), GO → racing, the end → results. */
  private hostWork(): void {
    const room = this.room!;
    room.hostTick(Date.now());
    const m = room.meta;
    if (this.round !== m.round || this.marked >= m.round) return;
    const now = this.b.serverNow();
    if (m.state === 'countdown' && now >= this.startAt) void room.markRacing();
    if (m.state !== 'racing' && m.state !== 'countdown') return;
    const over = raceOver({
      racers: this.racers.map((uid) => ({ uid, connected: room.players[uid] !== undefined && room.players[uid].connected !== false })),
      results: room.results[String(this.round)] ?? {},
      startAt: this.startAt,
      timeLimit: this.timeLimit,
      grace: MP.MP_RESULT_GRACE,
      now,
    });
    if (over) {
      this.marked = this.round;
      void room.markResults();
    }
  }

  /** Run the fixed steps the shared clock asks for (called every ~16 ms). */
  tick(): void {
    const room = this.room;
    if (!room || this.dropped || room.isDisposed) return;
    if (room.isHost) this.hostWork();
    const sim = this.sim;
    if (!sim || this.sender.stopped) return;
    const tt = raceTime(this.b.serverNow(), this.startAt);
    if (tt < 0) return;
    if (!this.started) {
      this.started = true;
      if (tt > MP.MP_LATE_START) sim.startClockAt(tt);
    }
    const n = mpSteps(sim.tw, tt, FIXED_DT);
    for (let i = 0; i < n && !this.sender.stopped; i++) {
      const timed = this.lastOutcome === 'running';
      autopilot(sim.car, sim.tracker.frame, sim.track, timed ? sim.autopilotCars(this.cars) : null, this.inp, timed ? undefined : AP_CRUISE_FINISH, undefined, undefined, sim.tracker.sU, sim.jumps);
      sim.step(this.inp, FIXED_DT, timed);
      let out = simOutcome(sim);
      if (timed && out === 'running' && sim.run.elapsed >= sim.course.timeLimit) {
        sim.run.outcome = 'dnf';
        out = 'dnf';
      }
      if (out !== 'running' && this.lastOutcome === 'running') {
        const timeMs = out === 'goal' ? Math.round(sim.timing.finishTime * 1000) : null;
        void room.submitResult(this.round, { outcome: out, timeMs, sU: sim.tracker.sU });
      }
      this.lastOutcome = out;
      const f = this.sender.step(sim, this.inp.brake > 0, out, tt);
      if (f) room.sendState(f);
    }
  }

  async leave(): Promise<void> {
    if (!this.dropped) await this.room?.leave();
    else this.room?.dispose();
    this.room = null;
    this.sim = null;
  }

  /** Debug: the bot's network drops for good (its onDisconnect ops run, SPEC 16.10). */
  drop(): void {
    this.dropped = true;
    this.b.setConnected(false);
    this.room?.dispose();
  }

  get gone(): boolean {
    return this.dropped;
  }
}

export class MockBots {
  readonly bots: MockBot[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private joinTimers: Array<ReturnType<typeof setTimeout>> = [];
  private seq = 0;

  constructor(
    readonly db: MemoryDb,
    private readonly courses: readonly CourseDef[],
    private readonly env: RoomEnv,
    private readonly rules?: MemoryRule,
  ) {}

  private make(): MockBot {
    const k = ++this.seq;
    const b = new MemoryBackend({ uid: `mock-bot-${k}-${Math.random().toString(36).slice(2, 6)}`, db: this.db, rules: this.rules, ...mockNetOptions() });
    const bot = new MockBot(b, `BOT-${k}`, this.courses, this.env);
    this.bots.push(bot);
    this.timer ??= setInterval(() => {
      for (const x of this.bots) x.tick();
    }, 16);
    return bot;
  }

  /** `count` bots join room `code`: the first after `delay` ms, then `gap` apart. */
  spawn(code: string, count: number, delay: number = MP.MOCK_BOT_JOIN_GAP, gap: number = MP.MOCK_BOT_JOIN_GAP): void {
    const n = Math.max(0, Math.min(MP.MP_MAX_PLAYERS - 1, count));
    for (let i = 0; i < n; i++) {
      const bot = this.make();
      this.joinTimers.push(setTimeout(() => void bot.join(code), delay + i * gap));
    }
  }

  /** A public room hosted by a bot with `guests` more bots in it (mockrooms). */
  async hostRoom(s: Omit<RoomSettings, 'visibility'>, guests: number): Promise<string | null> {
    const host = this.make();
    const code = await host.host({ ...s, visibility: 'public' });
    if (!code) return null;
    for (let i = 0; i < guests; i++) await this.make().join(code);
    return code;
  }

  /** Debug「ボットを切断」: the bot host of room `code` (else a bot in it) drops. Its name, or null. */
  drop(code: string | null): string | null {
    const live = this.bots.filter((b) => !b.gone && b.room && !b.room.isDisposed && (code === null || b.room.code === code));
    const bot = live.find((b) => b.room!.isHost) ?? live[0];
    if (!bot) return null;
    bot.drop();
    return bot.name;
  }

  /** The bots of room `code` leave (the player left it). */
  async leaveRoom(code: string): Promise<void> {
    const mine = this.bots.filter((b) => b.room?.code === code);
    await Promise.all(mine.map((b) => b.leave()));
    for (const b of mine) this.bots.splice(this.bots.indexOf(b), 1);
  }

  async dispose(): Promise<void> {
    for (const t of this.joinTimers) clearTimeout(t);
    this.joinTimers = [];
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    await Promise.all(this.bots.map((b) => b.leave()));
    this.bots.length = 0;
  }
}

export type MockRoomKind = 'wait' | 'full' | 'racing' | 'private' | 'stale' | 'protocol';

/** The rooms of &mockrooms=N, in order (SPEC 16.13): the first is always a live room of 2 players. */
export const MOCK_ROOM_KINDS: readonly MockRoomKind[] = ['wait', 'full', 'racing', 'private', 'stale', 'protocol'];

/**
 * &mockrooms=N (SPEC 16.13): N public rooms on the virtual server. 'wait' is hosted by a live bot (+ 1 bot,
 * auto start once the player joins); the others are static data whose index entry still lists them (an
 * outdated count 3 for the full one, a started / private room, a stale entry, another protocol), older than
 * the live one so the quick match meets them first. Their entries are refreshed like a host would (except
 * the stale one) until a sweep removes them. Returns a stop function.
 */
export async function seedMockRooms(bots: MockBots, n: number, courses: readonly CourseDef[]): Promise<() => void> {
  const kinds = MOCK_ROOM_KINDS.slice(0, Math.max(0, Math.min(MP.MOCK_ROOMS_MAX, n)));
  const db = bots.db;
  const now = Date.now();
  const root = db.root as Record<string, Record<string, Record<string, unknown>>>;
  root.v1 ??= {};
  const rooms = (root.v1.rooms ??= {}) as Record<string, unknown>;
  const lobbies = (root.v1.lobbies ??= {}) as Record<string, Record<string, unknown>>;
  const statics: string[] = [];
  kinds.forEach((kind, i) => {
    if (kind === 'wait') return;
    const c = courses[i % courses.length];
    const code = String(7000 + i);
    const players = kind === 'full' ? 4 : 2;
    const uids = Array.from({ length: players }, (_, k) => `mock-static-${code}-${k}`);
    const protocol = kind === 'protocol' ? MP.MP_PROTOCOL + 1 : MP.MP_PROTOCOL;
    const created = now - 60_000;
    rooms[code] = {
      meta: {
        hostUid: uids[0],
        state: kind === 'racing' ? 'racing' : 'lobby',
        visibility: kind === 'private' ? 'private' : 'public',
        protocol,
        appVersion: 'mock',
        course: c.id,
        courseVersion: c.version,
        mode: 'survival',
        bosozoku: 'auto',
        trafficSeed: 1,
        round: kind === 'racing' ? 1 : 0,
        startAt: now - 20_000,
        createdAt: created,
        expiresAt: created + MP.ROOM_TTL - 60_000,
      },
      slots: Object.fromEntries(uids.map((u, k) => [String(k), u])),
      players: Object.fromEntries(uids.map((u, k) => [u, { name: `NPC-${code}-${k + 1}`, slot: k, ready: true, connected: true, joinedAt: created }])),
    };
    lobbies[code] = {
      course: c.id,
      mode: 'survival',
      count: Math.min(3, players),
      protocol,
      boardKey: boardKey(c.id, c.version),
      createdAt: created,
      updatedAt: kind === 'stale' ? now - MP.MOCK_STALE_AGE : now,
    };
    if (kind !== 'stale') statics.push(code);
  });
  db.changed();
  if (kinds.includes('wait')) {
    const c = courses[0];
    await bots.hostRoom({ course: c.id, courseVersion: c.version, mode: 'survival', bosozoku: 'auto' }, 1);
  }
  const timer = setInterval(() => {
    const l = ((db.root.v1 as Record<string, unknown> | undefined)?.lobbies ?? {}) as Record<string, Record<string, unknown>>;
    for (const code of statics) if (l[code]) l[code].updatedAt = Date.now();
    db.changed();
  }, MP.LOBBY_HEARTBEAT);
  return () => clearInterval(timer);
}

