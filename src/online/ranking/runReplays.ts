// v1.9 ranking replays (docs/SPEC_RANKING_REPLAYS.md): each ranked player's PB run as HDAZ positions (the
// #1 ghost format, topGhost.ts) at `/v1/runs/<board>/<mode>/<uid>` = { timeMs, at, fmt, data, skin? }, one
// per player (overwritten by the next PB). The ranking list only carries the flag `rp` (= timeMs when the
// run is stored) and the skin `sk`; a run itself is read one at a time when its ▶ is pressed.
//   - offer: after an own ranked record within RUNS.KEEP_TOP_N, upload the own PB ghost (atomic runs + rp)
//   - fetch: one run (LRU memory cache of RUNS.CACHE_MAX, shared in-flight reads, misses kept FAIL_TTL)
//   - removeOwn: the own run once the own rank fell out of the top (runs + rp removed)
//   - maintain: once per board × mode and session, backfill an own record without run / remove an own run
// Never rejects; online off / offline simply give 'skip' / 'failed' / { ok: false }.
import { RUNS, TOP_GHOST } from '../../config/online';
import { isSkinId, type SkinId } from '../../config/skins';
import type { GameMode } from '../../gameplay/GameMode';
import { GhostPlayer, type GhostMeta } from '../../gameplay/Ghost';
import { SERVER_TIMESTAMP, type FailReason } from '../backend/Backend';
import type { OnlineService } from '../OnlineService';
import type { OnlineStore } from '../OnlineStore';
import type { BoardView } from './Ranking';
import { lbPath, type LbEntry } from './submitQueue';
import { decodeTopGhost, encodeTopGhost } from './topGhost';

export const runPath = (board: string, mode: GameMode, uid: string): string => `/v1/runs/${board}/${mode}/${uid}`;

/** /v1/runs/{board}/{mode}/{uid}. */
export interface RunRecord {
  timeMs: number;
  at: unknown;
  fmt: string;
  data: string;
  skin?: string;
  /** Reserved (input tape, not sent yet). */
  tape?: string;
}

/** A decoded run, ready to replay. */
export interface RunReplay {
  uid: string;
  timeMs: number;
  player: GhostPlayer;
  /** The skin it was driven with (null: unknown → default). */
  skin: SkinId | null;
}

/** none: nothing stored; stale: the stored run is of another time; broken: unreadable data. */
export type RunFailReason = 'none' | 'stale' | 'broken' | FailReason;
export type RunFetch = { ok: true; run: RunReplay } | { ok: false; reason: RunFailReason };

export type RunOfferResult = 'sent' | 'skip' | 'failed';

export interface RunOfferArgs {
  board: string;
  mode: GameMode;
  /** The own ranked time (the server record). */
  timeMs: number;
  /** The own rank label (`3`, `1000+`, null = unknown). */
  rank: string | null;
  /** The own PB ghost (HDAG base64); must end within TOP_GHOST.TIME_TOLERANCE of timeMs. */
  pbGhost: string | null;
  /** Skin of that run (the lb `sk` wins when the entry has one). */
  skin: SkinId | null;
  meta: GhostMeta;
  /** A room race record (never uploaded: the local PB ghost seldom matches it). */
  mp?: boolean;
}

/** `12` → 12; `1000+` / null / anything else → null. */
export function rankNumber(rank: string | null): number | null {
  return rank !== null && /^\d+$/.test(rank) ? Number(rank) : null;
}

/** Rank within RUNS.KEEP_TOP_N (upload allowed). */
export function withinKeep(rank: string | null, keep: number = RUNS.KEEP_TOP_N): boolean {
  const n = rankNumber(rank);
  return n !== null && n >= 1 && n <= keep;
}

/** Rank beyond KEEP_TOP_N + DROP_MARGIN (`1000+` included): the own run goes. */
export function beyondKeep(rank: string | null, keep: number = RUNS.KEEP_TOP_N + RUNS.DROP_MARGIN): boolean {
  if (rank === null) return false;
  const n = rankNumber(rank);
  return n === null ? /^\d+\+$/.test(rank) : n > keep;
}

/** Misses worth remembering FAIL_TTL (offline / timeout are asked again right away). */
const REMEMBER: ReadonlySet<RunFailReason> = new Set<RunFailReason>(['none', 'stale', 'broken', 'denied', 'error']);

export class RunReplayService {
  /** Decoded runs, least recently used first (Map insertion order). */
  private readonly cache = new Map<string, RunReplay>();
  private readonly fails = new Map<string, { at: number; reason: RunFailReason }>();
  private readonly inflight = new Map<string, Promise<RunFetch>>();
  /** Boards × modes whose own backfill / clean-up already ran this session. */
  private readonly maintained = new Set<string>();

  constructor(
    private readonly online: OnlineService,
    private readonly store: OnlineStore,
    private readonly log: (msg: string, e?: unknown) => void = () => {},
    private readonly now: () => number = Date.now,
  ) {}

  private key(board: string, mode: GameMode, uid: string, timeMs: number): string {
    return `${board}/${mode}/${uid}@${timeMs}`;
  }

  /** The run of that record is in the memory cache (playable offline). */
  has(board: string, mode: GameMode, uid: string, timeMs: number): boolean {
    return this.cache.has(this.key(board, mode, uid, timeMs));
  }

  /** Decoded runs held. */
  get cacheSize(): number {
    return this.cache.size;
  }

  /** Forget cached runs / misses of a board × mode (one uid, or all). */
  invalidate(board: string, mode: GameMode, uid?: string): void {
    const prefix = uid === undefined ? `${board}/${mode}/` : `${board}/${mode}/${uid}@`;
    for (const m of [this.cache, this.fails]) {
      for (const k of [...m.keys()]) if (k.startsWith(prefix)) m.delete(k);
    }
  }

  clear(): void {
    this.cache.clear();
    this.fails.clear();
    this.maintained.clear();
  }

  private put(k: string, run: RunReplay): void {
    this.cache.delete(k);
    this.cache.set(k, run);
    while (this.cache.size > RUNS.CACHE_MAX) {
      const oldest = this.cache.keys().next().value as string;
      this.cache.delete(oldest);
    }
  }

  /**
   * The run of record uid × timeMs on board × mode (course `meta`): memory cache first, else one read of
   * its own path. A run of another time is 'stale'; another course / version or bad data is 'broken'.
   */
  fetch(board: string, mode: GameMode, uid: string, timeMs: number, meta: GhostMeta): Promise<RunFetch> {
    const k = this.key(board, mode, uid, timeMs);
    const hit = this.cache.get(k);
    if (hit) {
      this.put(k, hit); // most recently used
      return Promise.resolve({ ok: true, run: hit });
    }
    const f = this.fails.get(k);
    if (f && this.now() - f.at < RUNS.FAIL_TTL) return Promise.resolve({ ok: false, reason: f.reason });
    if (!this.online.enabled) return Promise.resolve({ ok: false, reason: 'disabled' });
    const busy = this.inflight.get(k);
    if (busy) return busy;
    const p = this.load(k, board, mode, uid, timeMs, meta).finally(() => this.inflight.delete(k));
    this.inflight.set(k, p);
    return p;
  }

  private async load(k: string, board: string, mode: GameMode, uid: string, timeMs: number, meta: GhostMeta): Promise<RunFetch> {
    let out: RunFetch;
    try {
      const r = await this.online.run((b) => b.get<Partial<RunRecord>>(runPath(board, mode, uid)));
      out = r.ok ? parseRun(r.value, uid, timeMs, meta) : { ok: false, reason: r.reason };
    } catch (e) {
      this.log('run fetch', e);
      out = { ok: false, reason: 'error' };
    }
    if (out.ok) {
      this.fails.delete(k);
      this.put(k, out.run);
    } else if (REMEMBER.has(out.reason)) this.fails.set(k, { at: this.now(), reason: out.reason });
    if (!out.ok && out.reason === 'broken') this.log('run: broken data');
    return out;
  }

  /**
   * The own record timeMs on board × mode was ranked `rank`: within KEEP_TOP_N, upload the own PB ghost
   * (one atomic write of the run and the lb flag `rp`, plus `sk` when the entry has none).
   */
  async offer(a: RunOfferArgs): Promise<RunOfferResult> {
    try {
      const name = this.store.get().name;
      if (!this.online.enabled || !name || !a.pbGhost || a.mp || !withinKeep(a.rank)) return 'skip';
      const g = GhostPlayer.decode(a.pbGhost, a.meta);
      if (!g || Math.abs(g.duration - a.timeMs / 1000) > TOP_GHOST.TIME_TOLERANCE) return 'skip';
      if (!(await this.online.connect())) return 'failed';
      const uid = this.online.uid;
      if (!uid) return 'failed';
      const own = await this.online.run((b) => b.get<Partial<LbEntry>>(lbPath(a.board, a.mode, uid)));
      if (!own.ok) return 'failed';
      const e = own.value;
      if (!e || e.timeMs !== a.timeMs || e.rp === a.timeMs) return 'skip';
      const data = encodeTopGhost(g);
      if (!data || data.length > RUNS.MAX_CHARS) return 'skip';
      const skin = isSkinId(e.sk) ? e.sk : a.skin;
      const rec: RunRecord = { timeMs: a.timeMs, at: SERVER_TIMESTAMP, fmt: RUNS.FORMAT, data, ...(skin ? { skin } : {}) };
      const lb = `lb/${a.board}/${a.mode}/${uid}`;
      const upd: Record<string, unknown> = { [`runs/${a.board}/${a.mode}/${uid}`]: rec, [`${lb}/rp`]: a.timeMs };
      if (skin && e.sk === undefined) upd[`${lb}/sk`] = skin;
      const w = await this.online.run((b) => b.update('/v1', upd));
      this.invalidate(a.board, a.mode, uid);
      if (!w.ok) this.log(`run upload ${w.reason}`);
      return w.ok ? 'sent' : 'failed';
    } catch (e) {
      this.log('run offer', e);
      return 'failed';
    }
  }

  /** Remove the own run of board × mode and its lb flag (the own rank left the top). */
  async removeOwn(board: string, mode: GameMode): Promise<'removed' | 'failed'> {
    try {
      if (!this.online.enabled || !(await this.online.connect())) return 'failed';
      const uid = this.online.uid;
      if (!uid) return 'failed';
      const w = await this.online.run((b) => b.update('/v1', { [`runs/${board}/${mode}/${uid}`]: null, [`lb/${board}/${mode}/${uid}/rp`]: null }));
      this.invalidate(board, mode, uid);
      if (!w.ok) this.log(`run remove ${w.reason}`);
      return w.ok ? 'removed' : 'failed';
    } catch (e) {
      this.log('run remove', e);
      return 'failed';
    }
  }

  /**
   * After a ranking read of board × mode (once per session each): remove the own run when the own rank is
   * beyond the top, or upload the own record's run when it is in the top without one (an older PB that
   * still matches the local PB ghost). 'skip' when there is nothing to do.
   */
  async maintain(
    board: string,
    mode: GameMode,
    view: BoardView,
    local: () => { pbGhost: string | null; skin: SkinId | null },
    meta: GhostMeta,
  ): Promise<RunOfferResult | 'removed'> {
    const k = `${board}/${mode}`;
    const uid = this.online.uid;
    if (this.maintained.has(k) || !uid || !this.store.get().name) return 'skip';
    let r: RunOfferResult | 'removed' = 'skip';
    if (view.myHasRun && beyondKeep(view.myRank)) {
      this.maintained.add(k);
      r = await this.removeOwn(board, mode);
    } else {
      const mine = view.rows.find((x) => x.me && x.uid === uid);
      if (!mine || mine.hasRun || !withinKeep(String(mine.rank))) return 'skip';
      this.maintained.add(k);
      const l = local();
      r = await this.offer({ board, mode, timeMs: mine.timeMs, rank: String(mine.rank), pbGhost: l.pbGhost, skin: l.skin, meta });
    }
    if (r === 'failed') this.maintained.delete(k); // try again on a later read
    return r;
  }
}

/** A read /v1/runs value → the replay of record uid × timeMs (course `meta`). */
export function parseRun(v: Partial<RunRecord> | null, uid: string, timeMs: number, meta: GhostMeta): RunFetch {
  if (v === null || typeof v !== 'object') return { ok: false, reason: 'none' };
  if (typeof v.data !== 'string' || typeof v.timeMs !== 'number') return { ok: false, reason: 'broken' };
  if (v.timeMs !== timeMs) return { ok: false, reason: 'stale' };
  if (v.fmt !== RUNS.FORMAT) return { ok: false, reason: 'broken' };
  const player = decodeTopGhost(v.data, meta);
  if (!player) return { ok: false, reason: 'broken' };
  return { ok: true, run: { uid, timeMs, player, skin: isSkinId(v.skin) ? v.skin : null } };
}
