// Online #1 ghost (SPEC 15.11, v1.4): the fastest player's ghost per board × mode at `/v1/ghosts/<board>/<mode>`
// = { uid, name, timeMs, at, data }. `data` is a compact base64 ghost (TOP_GHOST.RATE Hz, int16 deltas):
//   'HDAZ' | u16 format | u16 courseVersion | u16 rate | u16 idLength | u32 count | courseId (padded to 4) |
//   f32 x0 y0 z0 θ0 sU0 | i16 Δx[n−1] Δy[n−1] Δz[n−1] (POS_Q m) Δθ[n−1] (ANGLE_Q rad) ΔsU[n−1] (POS_Q m) |
//   u8 flags[n]
// Deltas are taken from the reconstructed previous value, so the quantisation never drifts. A 60 s run is
// ≈ 10 KB (≈ 13 000 base64 chars, cap TOP_GHOST.MAX_CHARS in database.rules.json).
//   - TopGhostService.fetch: read + decode (memory cache; null when there is none / offline / broken)
//   - TopGhostService.offer: after an own submission that is #1 on the board, upload the own PB ghost when
//     it is faster than the stored one (the rules also allow only the own ranked time, only faster).
// Never rejects; online off / offline / Firebase missing simply give null / 'skip'.
import { TOP_GHOST } from '../../config/online';
import type { GameMode } from '../../gameplay/GameMode';
import { base64ToBytes, bytesToBase64, createGhostSample, GhostPlayer, type GhostMeta } from '../../gameplay/Ghost';
import { SERVER_TIMESTAMP } from '../backend/Backend';
import type { OnlineService } from '../OnlineService';
import type { OnlineStore } from '../OnlineStore';
import { lbPath, type LbEntry } from './submitQueue';

const MAGIC = [72, 68, 65, 90]; // 'HDAZ'
const FORMAT = 1;
const I16 = 32767;

export interface TopGhostRecord {
  uid: string;
  name: string;
  timeMs: number;
  at: unknown;
  data: string;
}

/** A decoded #1 ghost, ready to race. */
export interface TopGhost {
  uid: string;
  name: string;
  timeMs: number;
  player: GhostPlayer;
}

export const ghostPath = (board: string, mode: GameMode): string => `/v1/ghosts/${board}/${mode}`;

const validName = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/**
 * The name on the #1 ghost's tag: the ghost owner's ranking entry name (kept up to date by saveName, so a
 * renamed #1 / an old ghost stored with an earlier name shows the current name), else the name stored with
 * the ghost, else `???`.
 */
export function topGhostName(ghostName: unknown, rankName: unknown): string {
  if (validName(rankName)) return rankName;
  if (validName(ghostName)) return ghostName;
  return '???';
}

/** Resample `g` to `rate` Hz (the last sample is the end pose) and pack it; null if a delta overflows. */
export function encodeTopGhost(g: GhostPlayer, rate: number = TOP_GHOST.RATE): string | null {
  const n = Math.max(2, Math.ceil(g.duration * rate - 1e-9) + 1);
  const smp = createGhostSample();
  const id = g.meta.courseId.slice(0, 255);
  const idPad = Math.ceil(id.length / 4) * 4;
  const head = 16 + idPad;
  const bytes = new Uint8Array(head + 20 + (n - 1) * 10 + n);
  const dv = new DataView(bytes.buffer);
  MAGIC.forEach((c, i) => (bytes[i] = c));
  dv.setUint16(4, FORMAT, true);
  dv.setUint16(6, g.meta.courseVersion, true);
  dv.setUint16(8, rate, true);
  dv.setUint16(10, id.length, true);
  dv.setUint32(12, n, true);
  for (let i = 0; i < id.length; i++) bytes[16 + i] = id.charCodeAt(i) & 127;
  const q = [TOP_GHOST.POS_Q, TOP_GHOST.POS_Q, TOP_GHOST.POS_Q, TOP_GHOST.ANGLE_Q, TOP_GHOST.POS_Q];
  const prev = new Float64Array(5);
  const dOff = head + 20;
  const flagsOff = dOff + (n - 1) * 10;
  for (let k = 0; k < n; k++) {
    g.sampleAt(Math.min(k / rate, g.duration), smp);
    const v = [smp.x, smp.y, smp.z, smp.heading, smp.sU];
    if (k === 0) {
      for (let c = 0; c < 5; c++) {
        dv.setFloat32(head + c * 4, v[c], true);
        prev[c] = Math.fround(v[c]);
      }
    } else {
      for (let c = 0; c < 5; c++) {
        let d = v[c] - prev[c];
        if (c === 3) d = Math.atan2(Math.sin(d), Math.cos(d)); // θ along the shortest arc
        const iq = Math.round(d / q[c]);
        if (Math.abs(iq) > I16) return null;
        dv.setInt16(dOff + (c * (n - 1) + (k - 1)) * 2, iq, true);
        prev[c] += iq * q[c];
      }
    }
    bytes[flagsOff + k] = smp.flags;
  }
  return bytesToBase64(bytes);
}

/** Unpack `data`; null when broken or (with `expect`) for another course / version. */
export function decodeTopGhost(data: string, expect?: GhostMeta): GhostPlayer | null {
  const bytes = base64ToBytes(data);
  if (!bytes || bytes.length < 16) return null;
  for (let i = 0; i < 4; i++) if (bytes[i] !== MAGIC[i]) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint16(4, true) !== FORMAT) return null;
  const courseVersion = dv.getUint16(6, true);
  const rate = dv.getUint16(8, true);
  const idLen = dv.getUint16(10, true);
  const n = dv.getUint32(12, true);
  const head = 16 + Math.ceil(idLen / 4) * 4;
  if (rate <= 0 || n < 2 || bytes.length !== head + 20 + (n - 1) * 10 + n) return null;
  let courseId = '';
  for (let i = 0; i < idLen; i++) courseId += String.fromCharCode(bytes[16 + i]);
  if (expect && (expect.courseId !== courseId || expect.courseVersion !== courseVersion)) return null;
  const q = [TOP_GHOST.POS_Q, TOP_GHOST.POS_Q, TOP_GHOST.POS_Q, TOP_GHOST.ANGLE_Q, TOP_GHOST.POS_Q];
  const cols = [0, 1, 2, 3, 4].map(() => new Float32Array(n));
  const dOff = head + 20;
  for (let c = 0; c < 5; c++) {
    let v = dv.getFloat32(head + c * 4, true);
    cols[c][0] = v;
    for (let k = 1; k < n; k++) {
      v += dv.getInt16(dOff + (c * (n - 1) + (k - 1)) * 2, true) * q[c];
      cols[c][k] = c === 3 ? Math.atan2(Math.sin(v), Math.cos(v)) : v;
    }
  }
  const flags = bytes.slice(dOff + (n - 1) * 10, dOff + (n - 1) * 10 + n);
  return GhostPlayer.fromArrays({ courseId, courseVersion }, rate, { x: cols[0], y: cols[1], z: cols[2], heading: cols[3], sU: cols[4], flags });
}

export type OfferResult = 'sent' | 'skip' | 'failed';

interface CacheEntry {
  ghost: TopGhost | null;
  at: number;
  ok: boolean;
}

export class TopGhostService {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly online: OnlineService,
    private readonly store: OnlineStore,
    private readonly log: (msg: string, e?: unknown) => void = () => {},
    private readonly now: () => number = Date.now,
  ) {}

  /** Forget the cached ghost of a board × mode (after an own upload). */
  invalidate(board: string, mode: GameMode): void {
    this.cache.delete(`${board}/${mode}`);
  }

  /** Forget every cached ghost (after a name change). */
  clear(): void {
    this.cache.clear();
  }

  /**
   * The #1 ghost of board × mode for course `meta` (null: none, own, broken, online off / offline). Results
   * are cached CACHE_TTL (failures FAIL_TTL). `includeOwn`: also when the #1 is this player.
   */
  async fetch(board: string, mode: GameMode, meta: GhostMeta, includeOwn = false): Promise<TopGhost | null> {
    if (!this.online.enabled) return null;
    const key = `${board}/${mode}`;
    const hit = this.cache.get(key);
    const t = this.now();
    let ghost: TopGhost | null;
    if (hit && t - hit.at < (hit.ok ? TOP_GHOST.CACHE_TTL : TOP_GHOST.FAIL_TTL)) ghost = hit.ghost;
    else {
      try {
        const r = await this.online.run((b) => b.get<Partial<TopGhostRecord>>(ghostPath(board, mode)));
        ghost = r.ok ? this.parse(r.value, meta) : null;
        if (ghost) {
          // the owner's current ranking name wins over the name stored with the ghost (renamed / old ghosts)
          const uid = ghost.uid;
          const n = await this.online.run((b) => b.get<string>(`${lbPath(board, mode, uid)}/name`));
          ghost.name = topGhostName(ghost.name, n.ok ? n.value : null);
        }
        this.cache.set(key, { ghost, at: t, ok: r.ok });
      } catch (e) {
        this.log('top ghost fetch', e);
        return null;
      }
    }
    if (ghost && !includeOwn && ghost.uid === this.online.uid) return null;
    return ghost;
  }

  private parse(v: Partial<TopGhostRecord> | null, meta: GhostMeta): TopGhost | null {
    if (!v || typeof v.data !== 'string' || typeof v.uid !== 'string' || typeof v.timeMs !== 'number') return null;
    const player = decodeTopGhost(v.data, meta);
    if (!player) {
      this.log('top ghost: broken data');
      return null;
    }
    return { uid: v.uid, name: topGhostName(v.name, null), timeMs: v.timeMs, player };
  }

  /**
   * The own run `timeMs` was just ranked on board × mode: when it is the #1 of the board and faster than
   * the stored ghost, upload `pbGhost` (the own PB ghost, HDAG base64, must end within TIME_TOLERANCE of
   * timeMs). Never rejects.
   */
  async offer(board: string, mode: GameMode, timeMs: number, pbGhost: string | null, meta: GhostMeta): Promise<OfferResult> {
    try {
      const name = this.store.get().name;
      if (!this.online.enabled || !name || !pbGhost) return 'skip';
      if (!(await this.online.connect())) return 'failed';
      const uid = this.online.uid;
      if (!uid) return 'failed';
      const g = GhostPlayer.decode(pbGhost, meta);
      if (!g || Math.abs(g.duration - timeMs / 1000) > TOP_GHOST.TIME_TOLERANCE) return 'skip';
      // the own ranked record must be this time, and nobody faster on the board
      const own = await this.online.run((b) => b.get<Partial<LbEntry>>(lbPath(board, mode, uid)));
      if (!own.ok || own.value?.timeMs !== timeMs) return own.ok ? 'skip' : 'failed';
      const top = await this.online.run((b) => b.queryOrdered<Partial<LbEntry>>(`/v1/lb/${board}/${mode}`, 'timeMs', { limitFirst: 1 }));
      if (!top.ok) return 'failed';
      const first = top.value[0];
      if (first && first[0] !== uid && typeof first[1].timeMs === 'number' && first[1].timeMs < timeMs) return 'skip';
      const cur = await this.online.run((b) => b.get<number>(`${ghostPath(board, mode)}/timeMs`));
      if (!cur.ok) return 'failed';
      if (typeof cur.value === 'number' && cur.value <= timeMs) return 'skip';
      const data = encodeTopGhost(g);
      if (!data || data.length > TOP_GHOST.MAX_CHARS) return 'skip';
      const rec: TopGhostRecord = { uid, name, timeMs, at: SERVER_TIMESTAMP, data };
      const w = await this.online.run((b) => b.set(ghostPath(board, mode), rec));
      this.invalidate(board, mode);
      if (!w.ok) this.log(`top ghost upload ${w.reason}`);
      return w.ok ? 'sent' : 'failed';
    } catch (e) {
      this.log('top ghost offer', e);
      return 'failed';
    }
  }
}
