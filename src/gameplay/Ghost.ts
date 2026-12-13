// Ghost recording / playback (SPEC 5.5). Pure TS. The ghost stores positions (not inputs), so it still
// plays back after tuning changes. Samples every GHOST.SAMPLE_EVERY fixed steps (30 Hz game time):
// x, y, z, θ, sU as Float32 plus a flags byte. Binary layout (little endian):
//   'HDAG' | u16 format version | u16 courseVersion | u16 sampleRate | u16 idLength | u32 count |
//   courseId (ASCII, padded to 4 bytes) | f32 x[count] | f32 y[count] | f32 z[count] | f32 θ[count] |
//   f32 sU[count] | u8 flags[count]
// encoded as base64 for localStorage.
import { GHOST } from '../config/ghost';
import { FIXED_DT } from '../config/tuning';
import { lerp, lerpAngle, wrapPi } from '../physics/math2d';

export const GHOST_FLAG = {
  DRIFT: 1, // bit0
  BRAKE: 2, // bit1
  MT_SHIFT: 2, // bits 2–3: mini-turbo level 0..3
  MT_MASK: 0b1100,
  BOOST: 16, // bit4
  AIR: 32, // bit5 (v1.1 jumps)
};

export interface GhostSample {
  x: number;
  y: number; // draw height (track + ramp / air, SPEC 11.2)
  z: number;
  heading: number;
  sU: number;
  flags: number;
}

export interface GhostMeta {
  courseId: string;
  courseVersion: number;
}

export function createGhostSample(): GhostSample {
  return { x: 0, y: 0, z: 0, heading: 0, sU: 0, flags: 0 };
}

/** Pack the per-step state into the flags byte. */
export function ghostFlags(drifting: boolean, brake: boolean, mtLevel: number, boost: boolean, air = false): number {
  return (
    (drifting ? GHOST_FLAG.DRIFT : 0) |
    (brake ? GHOST_FLAG.BRAKE : 0) |
    ((mtLevel & 3) << GHOST_FLAG.MT_SHIFT) |
    (boost ? GHOST_FLAG.BOOST : 0) |
    (air ? GHOST_FLAG.AIR : 0)
  );
}

export function ghostMtLevel(flags: number): number {
  return (flags & GHOST_FLAG.MT_MASK) >> GHOST_FLAG.MT_SHIFT;
}

const MAGIC = [0x48, 0x44, 0x41, 0x47]; // 'HDAG'
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

export function base64ToBytes(s: string): Uint8Array | null {
  if (s.length % 4 !== 0) return null;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((s.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    let n = 0;
    for (let j = 0; j < 4; j++) {
      const ch = s[i + j];
      const v = ch === '=' ? 0 : B64.indexOf(ch);
      if (v < 0 || (ch === '=' && i + j < s.length - pad)) return null;
      n = (n << 6) | v;
    }
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

/** Records one run (PLAYING). Call step() at PLAYING start and after every timed fixed step. */
export class GhostRecorder {
  private x: Float32Array;
  private y: Float32Array;
  private z: Float32Array;
  private h: Float32Array;
  private s: Float32Array;
  private f: Uint8Array;
  count = 0;
  private steps = 0;
  /** finish() already stored the final pose of this run. */
  private closed = false;

  constructor(
    capacity = 4096,
    readonly every = GHOST.SAMPLE_EVERY,
  ) {
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.z = new Float32Array(capacity);
    this.h = new Float32Array(capacity);
    this.s = new Float32Array(capacity);
    this.f = new Uint8Array(capacity);
  }

  /** Samples per second of game time. */
  get sampleRate(): number {
    return Math.round(1 / (FIXED_DT * this.every));
  }

  clear(): void {
    this.count = 0;
    this.steps = 0;
    this.closed = false;
  }

  private grow(): void {
    const cap = this.x.length * 2;
    const g = <T extends Float32Array | Uint8Array>(a: T): T => {
      const b = new (a.constructor as new (n: number) => T)(cap);
      b.set(a);
      return b;
    };
    this.x = g(this.x);
    this.y = g(this.y);
    this.z = g(this.z);
    this.h = g(this.h);
    this.s = g(this.s);
    this.f = g(this.f);
  }

  private put(p: GhostSample): void {
    if (this.count >= this.x.length) this.grow();
    const i = this.count++;
    this.x[i] = p.x;
    this.y[i] = p.y;
    this.z[i] = p.z;
    this.h[i] = p.heading;
    this.s[i] = p.sU;
    this.f[i] = p.flags;
  }

  /** One fixed step (the first call is t = 0): every `every`-th call is stored. */
  step(p: GhostSample): void {
    if (this.closed) return;
    if (this.steps % this.every === 0) this.put(p);
    this.steps++;
  }

  /**
   * End of the run (goal): store the final pose as the next sample slot unless this step was just
   * stored, so playback reaches the goal line (≤ every−1 steps late, i.e. ≤ 25 ms).
   */
  finish(p: GhostSample): void {
    if (this.closed) return;
    if ((this.steps - 1) % this.every !== 0) this.put(p);
    this.closed = true;
  }

  encode(meta: GhostMeta): string {
    const n = this.count;
    const id = meta.courseId.slice(0, 255);
    const idPad = Math.ceil(id.length / 4) * 4;
    const head = 16 + idPad;
    const bytes = new Uint8Array(head + n * 20 + n);
    const dv = new DataView(bytes.buffer);
    MAGIC.forEach((c, i) => (bytes[i] = c));
    dv.setUint16(4, GHOST.FORMAT_VERSION, true);
    dv.setUint16(6, meta.courseVersion, true);
    dv.setUint16(8, this.sampleRate, true);
    dv.setUint16(10, id.length, true);
    dv.setUint32(12, n, true);
    for (let i = 0; i < id.length; i++) bytes[16 + i] = id.charCodeAt(i) & 127;
    let o = head;
    for (const arr of [this.x, this.y, this.z, this.h, this.s]) {
      for (let i = 0; i < n; i++, o += 4) dv.setFloat32(o, arr[i], true);
    }
    bytes.set(this.f.subarray(0, n), o);
    return bytesToBase64(bytes);
  }

  /** Playback of the recording so far (e.g. the run that just set a PB). */
  toPlayer(meta: GhostMeta): GhostPlayer {
    return GhostPlayer.decode(this.encode(meta), meta)!;
  }
}

/** Plays a decoded ghost back. */
export class GhostPlayer {
  /** Prefix maximum of sU (monotone, for timeAt). */
  private readonly sMono: Float32Array;

  private constructor(
    readonly meta: GhostMeta,
    readonly sampleRate: number,
    readonly x: Float32Array,
    readonly y: Float32Array,
    readonly z: Float32Array,
    readonly heading: Float32Array,
    readonly sU: Float32Array,
    readonly flags: Uint8Array,
  ) {
    const n = sU.length;
    this.sMono = new Float32Array(n);
    let m = -Infinity;
    for (let i = 0; i < n; i++) {
      m = Math.max(m, sU[i]);
      this.sMono[i] = m;
    }
  }

  get count(): number {
    return this.sU.length;
  }

  /** Game time of the last sample (s). */
  get duration(): number {
    return (this.count - 1) / this.sampleRate;
  }

  /**
   * Playback from sample columns (the compact online #1 ghost, SPEC 15.11). Null when there are fewer than
   * 2 samples, the columns differ in length, the rate is not positive or a value is not finite.
   */
  static fromArrays(
    meta: GhostMeta,
    rate: number,
    cols: { x: Float32Array; y: Float32Array; z: Float32Array; heading: Float32Array; sU: Float32Array; flags: Uint8Array },
  ): GhostPlayer | null {
    const n = cols.sU.length;
    if (!(rate > 0) || n < 2) return null;
    const f = [cols.x, cols.y, cols.z, cols.heading, cols.sU];
    if (f.some((a) => a.length !== n || a.some((v) => !Number.isFinite(v))) || cols.flags.length !== n) return null;
    return new GhostPlayer({ ...meta }, rate, cols.x, cols.y, cols.z, cols.heading, cols.sU, cols.flags);
  }

  /** Decode base64 data; null if broken or (with `expect`) for another course / version. */
  static decode(b64: string, expect?: GhostMeta): GhostPlayer | null {
    const bytes = base64ToBytes(b64);
    if (!bytes || bytes.length < 16) return null;
    for (let i = 0; i < 4; i++) if (bytes[i] !== MAGIC[i]) return null;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint16(4, true) !== GHOST.FORMAT_VERSION) return null;
    const courseVersion = dv.getUint16(6, true);
    const rate = dv.getUint16(8, true);
    const idLen = dv.getUint16(10, true);
    const n = dv.getUint32(12, true);
    const head = 16 + Math.ceil(idLen / 4) * 4;
    if (rate <= 0 || n < 2 || bytes.length !== head + n * 21) return null;
    let courseId = '';
    for (let i = 0; i < idLen; i++) courseId += String.fromCharCode(bytes[16 + i]);
    if (expect && (expect.courseId !== courseId || expect.courseVersion !== courseVersion)) return null;
    const cols: Float32Array[] = [];
    let o = head;
    for (let c = 0; c < 5; c++) {
      const a = new Float32Array(n);
      for (let i = 0; i < n; i++, o += 4) a[i] = dv.getFloat32(o, true);
      if (a.some((v) => !Number.isFinite(v))) return null;
      cols.push(a);
    }
    const flags = bytes.slice(o, o + n);
    return new GhostPlayer({ courseId, courseVersion }, rate, cols[0], cols[1], cols[2], cols[3], cols[4], flags);
  }

  /** Interpolated sample at game time t (clamped to the recording; θ along the shortest arc). */
  sampleAt(t: number, out: GhostSample): GhostSample {
    const last = this.count - 1;
    const u = Math.min(last, Math.max(0, t * this.sampleRate));
    const i = Math.min(last - 1, Math.floor(u));
    const f = u - i;
    out.x = lerp(this.x[i], this.x[i + 1], f);
    out.y = lerp(this.y[i], this.y[i + 1], f);
    out.z = lerp(this.z[i], this.z[i + 1], f);
    out.heading = wrapPi(lerpAngle(this.heading[i], this.heading[i + 1], f));
    out.sU = lerp(this.sU[i], this.sU[i + 1], f);
    out.flags = this.flags[f < 0.5 ? i : i + 1];
    return out;
  }

  /**
   * Game time at which the ghost first reached progress sU (on the monotone prefix max of its sU,
   * interpolated). Before its start → 0, beyond its end → duration.
   */
  timeAt(sU: number): number {
    const m = this.sMono;
    const n = m.length;
    if (sU <= m[0]) return 0;
    if (sU >= m[n - 1]) return this.duration;
    let lo = 0;
    let hi = n - 1; // m[lo] < sU ≤ m[hi]
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (m[mid] < sU) lo = mid;
      else hi = mid;
    }
    const f = (sU - m[lo]) / (m[hi] - m[lo]);
    return (lo + f) / this.sampleRate;
  }
}
