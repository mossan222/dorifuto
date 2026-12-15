// A room of the online race (SPEC 16.3 / 16.4 / 16.9 / 16.10) over a Backend: create (code claim), join
// (slot transaction, compatibility check), READY, START (seed / startAt), results, back to the lobby,
// leave, the onDisconnect ops per phase and the host takeover. One instance per client; several share a
// MemoryDb in the tests and the mock bots. No Three.js / DOM. Every network call resolves to a Result.
//
// /v1/rooms/{code}:
//   meta    { hostUid, state, visibility, protocol, appVersion, course, courseVersion, mode, bosozoku,
//             trafficSeed, round, startAt, createdAt, expiresAt }
//   slots   { "0".."3": uid }                    (the 4-seat limit: first come, first served)
//   players { uid: { name, slot, ready, connected, joinedAt, skinId? } }   (skinId: v1.5, looks only)
//   state   { uid: frame }                        (racing only, overwritten, StateCodec)
//   results { round: { uid: { outcome, timeMs, sU, at } } }
// v1.3 quick match (SPEC 16.15): the public index /v1/lobbies/{code} is kept in step with the room (listed
// while public, waiting and 1–3 players) by whoever changes that — the joiner, the leaver, the host
// (START / visibility / settings / back to the lobby / heartbeat / takeover) and the server (the host's
// onDisconnect). Public lobbies and rematches start by themselves (autoStartLeft / hostTick).
import { MP } from '../../config/mp';
import { ONLINE } from '../../config/online';
import { isSkinId, type SkinId } from '../../config/skins';
import type { GameMode } from '../../gameplay/GameMode';
import { fail, ok, SERVER_TIMESTAMP, withTimeout, type Backend, type FailReason, type OnlineStatus, type Result } from '../backend/Backend';
import { boardKey } from '../ranking/boardKey';
import { LOBBIES_PATH, lobbyListed, type LobbyEntry } from './LobbyIndex';
import { claimRoomCode, cryptoU32, roomClaimable, type RandomU32 } from './RoomCode';
import type { RoomResult } from './Standings';
import type { MpFrame } from './StateCodec';

export const ROOMS_PATH = '/v1/rooms';

export type RoomPhase = 'lobby' | 'countdown' | 'racing' | 'results' | 'closed';
export type RoomVisibility = 'public' | 'private';
export type RoomBosozoku = 'auto' | 'off';

export interface RoomMeta {
  hostUid: string;
  state: RoomPhase;
  visibility: RoomVisibility;
  protocol: number;
  appVersion: string;
  course: string;
  courseVersion: number;
  mode: GameMode;
  bosozoku: RoomBosozoku;
  trafficSeed: number;
  round: number;
  /** Server time of GO (ms); absent before the first START. */
  startAt?: number;
  createdAt: number;
  expiresAt: number;
}

export interface RoomPlayer {
  name: string;
  slot: number;
  ready: boolean;
  connected: boolean;
  joinedAt: number;
  /** v1.5: the racer's car skin (other clients sanitise it; absent = old client → default). */
  skinId?: string;
}

/** What the host chooses (create / lobby). */
export interface RoomSettings {
  course: string;
  courseVersion: number;
  mode: GameMode;
  bosozoku: RoomBosozoku;
  visibility: RoomVisibility;
}

export interface RoomEnv {
  appVersion: string;
  /** Version of the local course data for an id (null = unknown course). */
  courseVersion(courseId: string): number | null;
  protocol?: number;
  /** Per-operation timeout (ms). */
  opTimeout?: number;
  /** Code generator / traffic seed source (tests). */
  codeRand?: RandomU32;
  seedRand?: RandomU32;
  log?: (msg: string) => void;
  /** v1.5: own car skin written to players/$uid/skinId (omitted when unknown). */
  skinId?: SkinId;
}

/** The skinId field of the own player node (nothing for a missing / unknown id). */
function skinField(env: RoomEnv): { skinId?: SkinId } {
  return isSkinId(env.skinId) ? { skinId: env.skinId } : {};
}

export type CreateFail = FailReason | 'exhausted';
export type JoinFail = FailReason | 'notFound' | 'version' | 'racing' | 'full' | 'notPublic';
export type RoomOpen<E> = { ok: true; room: Room } | { ok: false; reason: E };

/** Why START is not possible yet (null = it is). */
export type StartBlock = 'notHost' | 'phase' | 'players' | 'ready' | null;

export const ROOM_ERROR_TEXT: Record<JoinFail | 'exhausted', string> = {
  notFound: 'ルームが見つかりません',
  version: 'バージョンが違います。アプリを更新してください',
  racing: 'レース中です。終了後に参加してください',
  full: '満員です',
  notPublic: '公開ルームではありません',
  exhausted: 'ルームを作成できませんでした。もう一度お試しください',
  offline: 'オフラインのため利用できません',
  disabled: 'オンライン機能は無効です',
  denied: '権限がありません',
  timeout: '通信がタイムアウトしました',
  error: 'オンラインに接続できません',
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** RTDB may hand integer-keyed maps back as (sparse) arrays: always a string-keyed object. */
export function keyed<T>(v: unknown): Record<string, T> {
  const out: Record<string, T> = {};
  if (Array.isArray(v)) v.forEach((x, i) => x !== null && x !== undefined && (out[String(i)] = x as T));
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) if (x !== null && x !== undefined) out[k] = x as T;
  return out;
}

/** A uint32 traffic seed ≥ 1 (0 is the "not started" placeholder). */
function seedFrom(rand: RandomU32): number {
  return (rand() % 0x7fffffff) + 1;
}

type DisconnectPhase = 'lobby' | 'race';

/** What auto-starts (SPEC 16.15 public lobby, 16.9 rematch). */
export type AutoStartKind = 'public' | 'rematch';

/** The whole room node, as the create transaction writes it. */
interface RoomNode {
  meta?: Partial<RoomMeta>;
  [k: string]: unknown;
}

const phaseKind = (p: RoomPhase): DisconnectPhase => (p === 'lobby' || p === 'closed' ? 'lobby' : 'race');

export class Room {
  meta: RoomMeta;
  players: Record<string, RoomPlayer> = {};
  slots: Record<string, string> = {};
  /** results[round][uid]. */
  results: Record<string, Record<string, RoomResult>> = {};
  /** Any of meta / players / slots / results changed. */
  onChange: (() => void) | null = null;
  /** The room went away (closed / deleted / expired) while we were in it. */
  closed = false;
  private readonly unsubs: Array<() => void> = [];
  private armed: DisconnectPhase | null = null;
  private armedSlot = -1;
  private takingHost = false;
  private disposed = false;
  private gotMeta = false;
  private gotPlayers = false;
  private offline = false;
  private readonly submitted = new Set<number>();
  private readonly env: RoomEnv;
  /** The room's entry in the public index (null = not listed). */
  lobby: LobbyEntry | null = null;
  private indexArmed = false;
  private gotLobby = false;
  private lastBeat = Number.NEGATIVE_INFINITY;
  private autoKind: AutoStartKind | null = null;
  private autoSince = 0;
  private starting = false;
  /** Date.now() when the own connection went away (null = online). */
  offlineSince: number | null = null;

  private constructor(
    readonly b: Backend,
    readonly uid: string,
    readonly code: string,
    meta: RoomMeta,
    private me: RoomPlayer,
    env: RoomEnv,
  ) {
    this.meta = meta;
    this.env = env;
    this.players[uid] = me;
    this.slots[String(me.slot)] = uid;
  }

  get path(): string {
    return `${ROOMS_PATH}/${this.code}`;
  }

  get isHost(): boolean {
    return this.meta.hostUid === this.uid;
  }

  get phase(): RoomPhase {
    return this.meta.state;
  }

  get mySlot(): number {
    return this.me.slot;
  }

  get myReady(): boolean {
    return this.players[this.uid]?.ready ?? this.me.ready;
  }

  /** Players sorted by slot. */
  playerList(): Array<{ uid: string } & RoomPlayer> {
    return Object.entries(this.players)
      .map(([uid, p]) => ({ uid, ...p }))
      .sort((a, b) => a.slot - b.slot);
  }

  /** Seats taken. */
  seatCount(): number {
    return Object.keys(this.slots).length;
  }

  connectedUids(): string[] {
    return this.playerList()
      .filter((p) => p.connected !== false)
      .map((p) => p.uid);
  }

  private log(msg: string): void {
    this.env.log?.(`[room ${this.code}] ${msg}`);
  }

  private op<T>(p: Promise<Result<T>>): Promise<Result<T>> {
    return withTimeout(p, this.env.opTimeout ?? ONLINE.ONLINE_OP_TIMEOUT);
  }

  // ---------------------------------------------------------------- open

  /**
   * Create a room (SPEC 16.4): claim a free code with one transaction on the whole room node — meta, slot 0
   * and the own player, and nothing of an expired / closed room with that code (the rules allow writing the
   * node only while the code is free). A public room then registers its index entry.
   */
  static async create(b: Backend, uid: string, name: string, s: RoomSettings, env: RoomEnv): Promise<RoomOpen<CreateFail>> {
    const timeout = env.opTimeout ?? ONLINE.ONLINE_OP_TIMEOUT;
    const now = b.serverNow();
    const meta = {
      hostUid: uid,
      state: 'lobby' as RoomPhase,
      visibility: s.visibility,
      protocol: env.protocol ?? MP.MP_PROTOCOL,
      appVersion: env.appVersion,
      course: s.course,
      courseVersion: s.courseVersion,
      mode: s.mode,
      bosozoku: s.bosozoku,
      trafficSeed: 0,
      round: 0,
      createdAt: SERVER_TIMESTAMP,
      // a minute of margin: the rule caps it at server now + 2 h and our clock may be ahead
      expiresAt: now + MP.ROOM_TTL - 60_000,
    };
    const me: RoomPlayer = { name, slot: 0, ready: false, connected: true, joinedAt: Date.now(), ...skinField(env) };
    const node = { meta, slots: { '0': uid }, players: { [uid]: { ...me, joinedAt: SERVER_TIMESTAMP } } };
    let claimed: RoomMeta | null = null;
    const c = await claimRoomCode(async (code) => {
      const r = await withTimeout(
        b.transaction<RoomNode>(`${ROOMS_PATH}/${code}`, (cur) => (roomClaimable(cur?.meta ?? null, now) ? (node as unknown as RoomNode) : undefined)),
        timeout,
      );
      if (!r.ok) return r;
      if (r.value.committed) claimed = (r.value.value?.meta as RoomMeta | undefined) ?? null;
      return ok(r.value.committed);
    }, env.codeRand ?? cryptoU32);
    if (!c.ok) return { ok: false, reason: c.reason };
    const room = new Room(b, uid, c.code, claimed ?? ({ ...meta, createdAt: now } as unknown as RoomMeta), me, env);
    room.open();
    room.log('created');
    if (s.visibility === 'public') await room.syncLobby(1);
    return { ok: true, room };
  }

  /**
   * Join (SPEC 16.4): the room must exist, be compatible (protocol, course version) and wait in the
   * lobby; a free slot is claimed with a transaction. `ready` (quick match) joins READY; `requirePublic`
   * (quick match) refuses a private room. A public room's index gets the new count (the 4th player removes
   * it, SPEC 16.15).
   */
  static async join(b: Backend, uid: string, name: string, code: string, env: RoomEnv, opts: { ready?: boolean; requirePublic?: boolean } = {}): Promise<RoomOpen<JoinFail>> {
    const timeout = env.opTimeout ?? ONLINE.ONLINE_OP_TIMEOUT;
    const base = `${ROOMS_PATH}/${code}`;
    const m = await withTimeout(b.get<RoomMeta>(`${base}/meta`), timeout);
    if (!m.ok) return { ok: false, reason: m.reason };
    const meta = m.value;
    if (!meta || !isObj(meta) || meta.state === 'closed' || !(meta.expiresAt >= b.serverNow())) return { ok: false, reason: 'notFound' };
    if (meta.protocol !== (env.protocol ?? MP.MP_PROTOCOL) || env.courseVersion(meta.course) !== meta.courseVersion) return { ok: false, reason: 'version' };
    if (meta.state !== 'lobby') return { ok: false, reason: 'racing' };
    if (opts.requirePublic && meta.visibility !== 'public') return { ok: false, reason: 'notPublic' };
    const sl = await withTimeout(b.get<unknown>(`${base}/slots`), timeout);
    if (!sl.ok) return { ok: false, reason: sl.reason };
    const slots = keyed<string>(sl.value);
    let slot = -1;
    for (const [k, v] of Object.entries(slots)) if (v === uid) slot = Number(k); // already seated (rejoin)
    for (let i = 0; slot < 0 && i < MP.MP_MAX_PLAYERS; i++) {
      if (slots[String(i)]) continue;
      const t = await withTimeout(
        b.transaction<string>(`${base}/slots/${i}`, (cur) => (cur === null || cur === uid ? uid : undefined)),
        timeout,
      );
      if (!t.ok) {
        if (t.reason === 'denied') continue; // e.g. the race started meanwhile: the rules refuse
        return { ok: false, reason: t.reason };
      }
      if (t.value.committed) slot = i;
    }
    if (slot < 0) return { ok: false, reason: 'full' };
    const me: RoomPlayer = { name, slot, ready: opts.ready ?? false, connected: true, joinedAt: Date.now(), ...skinField(env) };
    const p = await withTimeout(b.set(`${base}/players/${uid}`, { ...me, joinedAt: SERVER_TIMESTAMP }), timeout);
    if (!p.ok) {
      void b.remove(`${base}/slots/${slot}`);
      return { ok: false, reason: p.reason };
    }
    const room = new Room(b, uid, code, meta, me, env);
    room.open();
    room.log(`joined slot ${slot}`);
    if (meta.visibility === 'public') {
      const count = Object.values(slots).filter((v) => v !== uid).length + 1;
      const le = await withTimeout(b.get<LobbyEntry>(`${LOBBIES_PATH}/${code}`), timeout);
      if (le.ok && le.value && isObj(le.value) && !room.gotLobby) room.lobby = le.value; // keep its createdAt
      await room.syncLobby(count);
    }
    return { ok: true, room };
  }

  private open(): void {
    const p = this.path;
    this.unsubs.push(
      this.b.subscribe<RoomMeta>(`${p}/meta`, (v) => this.onMeta(v)),
      this.b.subscribe<unknown>(`${p}/players`, (v) => this.onPlayers(v)),
      this.b.subscribe<unknown>(`${p}/slots`, (v) => {
        this.slots = keyed<string>(v);
        // the host keeps the index count right (a guest dropped / joined, a full room has a seat again)
        if (this.isHost && this.meta.state === 'lobby' && this.meta.visibility === 'public' && this.gotLobby) {
          const n = this.seatCount();
          if ((this.lobby?.count ?? 0) !== (lobbyListed('public', 'lobby', n) ? n : 0)) void this.syncLobby();
        }
        this.changed();
      }),
      this.b.subscribe<LobbyEntry>(`${LOBBIES_PATH}/${this.code}`, (v) => {
        this.lobby = v && isObj(v) ? v : null;
        this.gotLobby = true;
        this.changed();
      }),
      this.b.subscribe<unknown>(`${p}/results`, (v) => {
        const r = keyed<unknown>(v);
        this.results = {};
        for (const [round, m] of Object.entries(r)) {
          const out: Record<string, RoomResult> = {};
          for (const [uid, x] of Object.entries(keyed<Partial<RoomResult>>(m))) {
            // RTDB drops nulls: timeMs comes back missing for a non-goal
            out[uid] = { outcome: x.outcome ?? 'dnf', timeMs: typeof x.timeMs === 'number' ? x.timeMs : null, sU: typeof x.sU === 'number' ? x.sU : 0, at: x.at };
          }
          this.results[round] = out;
        }
        this.changed();
      }),
      this.b.onStatus((s) => this.onStatus(s)),
    );
    void this.arm(phaseKind(this.meta.state));
    void this.armIndex();
  }

  private changed(): void {
    if (this.disposed) return;
    try {
      this.onChange?.();
    } catch (e) {
      this.log(`onChange threw ${String(e)}`);
    }
  }

  private onMeta(v: RoomMeta | null): void {
    if (this.disposed) return;
    this.gotMeta = true;
    if (!v || !isObj(v)) {
      this.closed = true;
      this.meta = { ...this.meta, state: 'closed' };
      this.changed();
      return;
    }
    const prev = this.meta.state;
    this.meta = v;
    this.closed = v.state === 'closed';
    if (prev !== v.state) {
      // a new round / back in the lobby: READY starts over (each player clears its own flag)
      if ((v.state === 'lobby' || v.state === 'countdown') && this.myReady) void this.setReady(false);
      void this.arm(phaseKind(v.state));
    }
    void this.armIndex();
    this.checkHost();
    this.changed();
  }

  private onPlayers(v: unknown): void {
    if (this.disposed) return;
    this.gotPlayers = true;
    this.players = keyed<RoomPlayer>(v);
    const mine = this.players[this.uid];
    if (mine) this.me = mine;
    this.checkHost();
    this.changed();
  }

  /** Back online after a drop: the server ran our onDisconnect ops — arm them again and say we are here. */
  private onStatus(s: OnlineStatus): void {
    if (this.disposed) return;
    if (s === 'offline') {
      if (!this.offline) this.offlineSince = Date.now();
      this.offline = true;
      this.changed();
      return;
    }
    this.offlineSince = null;
    if (!this.offline) return;
    this.offline = false;
    this.armed = null;
    this.indexArmed = false; // the server ran (and dropped) our onDisconnect ops
    void this.reconnect();
  }

  private async reconnect(): Promise<void> {
    const base = this.path;
    const g = await this.op(this.b.get<RoomPlayer>(`${base}/players/${this.uid}`));
    if (!g.ok || this.disposed) return;
    if (g.value) {
      await this.op(this.b.update(`${base}/players/${this.uid}`, { connected: true }));
    } else {
      // removed while away (lobby): take a seat again if one is free
      const t = await this.op(this.b.transaction<string>(`${base}/slots/${this.me.slot}`, (cur) => (cur === null || cur === this.uid ? this.uid : undefined)));
      if (!t.ok || !t.value.committed) {
        this.closed = true; // seat gone: the room carries on without us
        this.changed();
        return;
      }
      await this.op(this.b.set(`${base}/players/${this.uid}`, { ...this.me, ready: false, connected: true, joinedAt: SERVER_TIMESTAMP }));
    }
    await this.arm(phaseKind(this.meta.state));
    await this.armIndex();
    if (this.isHost) await this.syncLobby();
    this.log('reconnected');
    this.changed();
  }

  /**
   * onDisconnect per phase (SPEC 16.10): lobby → the player and the seat go; countdown … results → the
   * player stays with connected = false, the seat is kept (its lobby op cancelled); the state frame goes in
   * both. Re-armed on every phase change (same paths, so the new op replaces the old one).
   */
  private async arm(phase: DisconnectPhase): Promise<void> {
    if (this.disposed || (this.armed === phase && this.armedSlot === this.me.slot)) return;
    this.armed = phase;
    this.armedSlot = this.me.slot;
    const base = this.path;
    const me = `${base}/players/${this.uid}`;
    const seat = `${base}/slots/${this.me.slot}`;
    if (phase === 'lobby') {
      await this.b.onDisconnect(me, 'remove');
      await this.b.onDisconnect(seat, 'remove');
    } else {
      await this.b.onDisconnect(me, { set: { ...this.me, connected: false } });
      await this.b.cancelDisconnect(seat);
    }
    await this.b.onDisconnect(`${base}/state/${this.uid}`, 'remove');
  }

  /**
   * Host takeover (SPEC 16.10): the host's player is gone or not connected → the connected player with
   * the smallest slot makes itself host with a transaction (only if the host is still the absent one).
   */
  private checkHost(): void {
    if (this.disposed || this.takingHost || !this.gotMeta || !this.gotPlayers || this.closed) return;
    if (!this.players[this.uid]) return;
    const host = this.meta.hostUid;
    const hp = this.players[host];
    if (hp && hp.connected !== false) return;
    const first = this.playerList().find((p) => p.connected !== false);
    if (!first || first.uid !== this.uid) return;
    this.takingHost = true;
    void this.op(this.b.transaction<RoomMeta>(`${this.path}/meta`, (cur) => (cur && cur.hostUid === host ? { ...cur, hostUid: this.uid } : undefined))).then((r) => {
      this.takingHost = false;
      if (r.ok && r.value.committed) {
        this.log('took over as host');
        // the new host lists the room again (if it still qualifies) and arms the index removal
        if (r.value.value) this.meta = r.value.value;
        void this.syncLobby().then(() => this.armIndex());
      }
    });
  }

  // ---------------------------------------------------------------- public index (SPEC 16.15)

  /** The index entry for `count` players (createdAt kept while the entry exists). */
  private lobbyEntry(count: number, m: RoomMeta = this.meta, keepCreated = true): Record<string, unknown> {
    return {
      course: m.course,
      mode: m.mode,
      count,
      protocol: m.protocol,
      boardKey: boardKey(m.course, m.courseVersion),
      createdAt: keepCreated && this.lobby ? this.lobby.createdAt : SERVER_TIMESTAMP,
      updatedAt: SERVER_TIMESTAMP,
    };
  }

  /** The index write that matches meta `m` with `count` players (an entry, or null = not listed). */
  private lobbyValue(count: number, m: RoomMeta = this.meta, keepCreated = true): Record<string, unknown> | null {
    return !this.closed && lobbyListed(m.visibility, m.state, count) ? this.lobbyEntry(count, m, keepCreated) : null;
  }

  /**
   * Bring the index in line with the room (SPEC 16.15): an entry while public, waiting and 1–3 players,
   * else none. A stale createdAt (the entry vanished meanwhile) is retried with a new one.
   */
  async syncLobby(count: number = this.seatCount()): Promise<Result<void>> {
    if (this.disposed) return ok(undefined);
    const path = `${LOBBIES_PATH}/${this.code}`;
    const v = this.lobbyValue(count);
    if (v === null) {
      if (!this.lobby && this.meta.visibility !== 'public') return ok(undefined);
      return this.op(this.b.remove(path));
    }
    let r = await this.op(this.b.set(path, v));
    if (!r.ok && r.reason === 'denied' && v.createdAt !== SERVER_TIMESTAMP) r = await this.op(this.b.set(path, this.lobbyEntry(count, this.meta, false)));
    if (r.ok) this.lastBeat = Date.now();
    return r;
  }

  /** The host's index removal on disconnect (SPEC 16.15): armed while host of a public lobby. */
  private async armIndex(): Promise<void> {
    const want = !this.disposed && !this.closed && this.isHost && this.meta.state === 'lobby' && this.meta.visibility === 'public';
    if (want === this.indexArmed) return;
    this.indexArmed = want;
    const path = `${LOBBIES_PATH}/${this.code}`;
    if (want) await this.b.onDisconnect(path, 'remove');
    else await this.b.cancelDisconnect(path);
  }

  /** Multi-path keys (relative to /v1) of a meta change plus the index that goes with it. */
  private metaWrite(patch: Partial<RoomMeta>, count: number = this.seatCount()): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) out[`rooms/${this.code}/meta/${k}`] = v;
    const next = { ...this.meta, ...patch };
    if (next.visibility === 'public' || this.meta.visibility === 'public' || this.lobby) out[`lobbies/${this.code}`] = this.lobbyValue(count, next);
    return out;
  }

  // ---------------------------------------------------------------- auto start

  private autoCondition(minPlayers: number): { kind: AutoStartKind; delay: number } | null {
    const m = this.meta;
    if (this.closed) return null;
    const on = this.playerList().filter((p) => p.connected !== false);
    if (m.state === 'lobby' && m.visibility === 'public') {
      if (on.length < MP.MP_MIN_PLAYERS) return null;
      if (on.some((p) => p.uid !== m.hostUid && !p.ready)) return null;
      return { kind: 'public', delay: on.length >= MP.MP_MAX_PLAYERS ? MP.PUBLIC_AUTOSTART_FULL : MP.PUBLIC_AUTOSTART };
    }
    if (m.state === 'results') {
      if (on.length < minPlayers || !on.every((p) => p.ready)) return null;
      return { kind: 'rematch', delay: MP.MP_REMATCH_AUTOSTART * 1000 };
    }
    return null;
  }

  /**
   * Auto start (SPEC 16.15 public lobby: ≥ 2 connected, every guest READY, 10 s / 5 s with 4; SPEC 16.9
   * rematch: everyone ready, 3 s): ms left, or null when nothing counts down. Every client tracks it on its
   * own clock (the display); the host starts at 0 (hostTick).
   */
  autoStartLeft(nowMs: number = Date.now(), minPlayers: number = MP.MP_MIN_PLAYERS): number | null {
    const c = this.autoCondition(minPlayers);
    if (!c) {
      this.autoKind = null;
      return null;
    }
    if (c.kind !== this.autoKind) {
      this.autoKind = c.kind;
      this.autoSince = nowMs;
    }
    return Math.max(0, this.autoSince + c.delay - nowMs);
  }

  get autoStartKind(): AutoStartKind | null {
    return this.autoKind;
  }

  /** The host, every frame: the index heartbeat of a public lobby and the auto start. */
  hostTick(nowMs: number = Date.now(), minPlayers: number = MP.MP_MIN_PLAYERS): void {
    if (this.disposed || !this.isHost) return;
    const m = this.meta;
    if (m.state === 'lobby' && m.visibility === 'public' && nowMs - this.lastBeat >= MP.LOBBY_HEARTBEAT) {
      this.lastBeat = nowMs;
      void this.syncLobby();
    }
    const left = this.autoStartLeft(nowMs, minPlayers);
    if (left === 0 && !this.starting) {
      this.starting = true;
      void this.start(this.autoKind === 'public' ? MP.MP_MIN_PLAYERS : minPlayers).finally(() => (this.starting = false));
    }
  }

  // ---------------------------------------------------------------- lobby

  setReady(on: boolean): Promise<Result<void>> {
    this.me = { ...this.me, ready: on };
    if (this.players[this.uid]) this.players[this.uid] = { ...this.players[this.uid], ready: on };
    return this.op(this.b.update(`${this.path}/players/${this.uid}`, { ready: on }));
  }

  /** Host, in the lobby: course / mode / bosozoku / visibility. */
  setSettings(p: Partial<RoomSettings>): Promise<Result<void>> {
    if (!this.isHost) return Promise.resolve(fail('denied'));
    if (this.meta.state !== 'lobby') return Promise.resolve(fail('denied'));
    const patch: Partial<RoomMeta> = {};
    for (const [k, v] of Object.entries(p)) if (v !== undefined) (patch as Record<string, unknown>)[k] = v;
    const w = this.metaWrite(patch);
    this.meta = { ...this.meta, ...patch };
    void this.armIndex();
    return this.op(this.b.update('/v1', w));
  }

  /** Why START cannot happen now (SPEC 16.4: ≥ minPlayers connected, every other one READY; a rematch from results too). */
  startBlock(minPlayers: number = MP.MP_MIN_PLAYERS): StartBlock {
    if (!this.isHost) return 'notHost';
    if (this.meta.state !== 'lobby' && this.meta.state !== 'results') return 'phase';
    const on = this.playerList().filter((p) => p.connected !== false);
    if (on.length < minPlayers) return 'players';
    if (on.some((p) => p.uid !== this.uid && !p.ready)) return 'ready';
    return null;
  }

  /**
   * Host START (SPEC 16.4): countdown with a new seed, round + 1 and GO at server now + MP_START_DELAY; the
   * index entry goes in the same multi-path update (SPEC 16.15).
   */
  async start(minPlayers: number = MP.MP_MIN_PLAYERS): Promise<Result<void>> {
    const block = this.startBlock(minPlayers);
    if (block) return fail('denied');
    const patch = {
      state: 'countdown' as RoomPhase,
      round: this.meta.round + 1,
      trafficSeed: seedFrom(this.env.seedRand ?? cryptoU32),
      startAt: Math.round(this.b.serverNow() + MP.MP_START_DELAY),
    };
    const r = await this.op(this.b.update('/v1', this.metaWrite(patch)));
    if (r.ok) this.meta = { ...this.meta, ...patch };
    return r;
  }

  // ---------------------------------------------------------------- race

  /** Host at GO: countdown → racing. */
  markRacing(): Promise<Result<void>> {
    if (!this.isHost || this.meta.state !== 'countdown') return Promise.resolve(ok(undefined));
    return this.op(this.b.update(`${this.path}/meta`, { state: 'racing' }));
  }

  /** Host when the race is over: → results. */
  markResults(): Promise<Result<void>> {
    if (!this.isHost || (this.meta.state !== 'racing' && this.meta.state !== 'countdown')) return Promise.resolve(ok(undefined));
    return this.op(this.b.update(`${this.path}/meta`, { state: 'results' }));
  }

  /** The own result of a round, once (SPEC 16.9). */
  submitResult(round: number, res: RoomResult): Promise<Result<void>> {
    if (this.submitted.has(round)) return Promise.resolve(ok(undefined));
    this.submitted.add(round);
    const v = { outcome: res.outcome, timeMs: res.timeMs, sU: Math.round(res.sU * 100) / 100, at: SERVER_TIMESTAMP };
    return this.op(this.b.set(`${this.path}/results/${round}/${this.uid}`, v));
  }

  hasSubmitted(round: number): boolean {
    return this.submitted.has(round);
  }

  /** The own state frame (fire and forget: never awaited inside a fixed step, SPEC 10.4). */
  sendState(frame: MpFrame): void {
    if (this.disposed) return;
    void this.b.set(`${this.path}/state/${this.uid}`, frame);
  }

  clearState(): void {
    if (this.disposed) return;
    void this.b.remove(`${this.path}/state/${this.uid}`);
  }

  /** Every client's frame (uid → raw frame), for the receive buffers. */
  subscribeStates(cb: (frames: Record<string, unknown>) => void): () => void {
    const un = this.b.subscribe<unknown>(`${this.path}/state`, (v) => cb(keyed<unknown>(v)));
    this.unsubs.push(un);
    return un;
  }

  /** Host: back to the lobby after a race (SPEC 16.9); a public room is listed again (SPEC 16.15). */
  toLobby(): Promise<Result<void>> {
    if (!this.isHost) return Promise.resolve(fail('denied'));
    return this.op(this.b.update('/v1', this.metaWrite({ state: 'lobby' })));
  }

  // ---------------------------------------------------------------- leave

  /**
   * Leave (SPEC 16.9): the index first (while we may still write it, SPEC 16.15), cancel the onDisconnect
   * ops, close the room if we are the last one, remove us.
   */
  async leave(): Promise<void> {
    if (this.disposed) return;
    const base = this.path;
    const others = this.connectedUids().filter((u) => u !== this.uid);
    const wasHost = this.isHost;
    const last = others.length === 0;
    if (this.meta.visibility === 'public' || this.lobby) {
      if (last) this.closed = true; // → no entry
      await this.syncLobby(Math.max(0, this.seatCount() - 1));
    }
    this.dispose();
    await Promise.all([
      this.b.cancelDisconnect(`${base}/players/${this.uid}`),
      this.b.cancelDisconnect(`${base}/slots/${this.me.slot}`),
      this.b.cancelDisconnect(`${base}/state/${this.uid}`),
      this.b.cancelDisconnect(`${LOBBIES_PATH}/${this.code}`),
    ]);
    if (wasHost && last) await this.op(this.b.update(`${base}/meta`, { state: 'closed' }));
    await this.op(this.b.remove(`${base}/state/${this.uid}`));
    await this.op(this.b.remove(`${base}/players/${this.uid}`));
    await this.op(this.b.remove(`${base}/slots/${this.me.slot}`));
    this.log('left');
  }

  /** Stop listening (no network writes). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const u of this.unsubs.splice(0)) u();
    this.onChange = null;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }
}
