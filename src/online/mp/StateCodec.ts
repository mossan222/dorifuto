// State frames (SPEC 16.6): what a client sends about its own car, ~15 Hz, as short keys with integer
// values (≈ 100 B of JSON). (x, z) are not sent: the receiver rebuilds them from (s, d) on its track, so
// interpolation follows the road. Pure TS.

/** Outcome of a run as the room knows it (SPEC 16.3 results; 'disconnected' is never sent in a frame). */
export type MpOutcome = 'running' | 'goal' | 'crash' | 'courseOut' | 'dnf' | 'retired';

export const OUTCOME_CODES: readonly MpOutcome[] = ['running', 'goal', 'crash', 'courseOut', 'dnf', 'retired'];

/** The wire frame (all integers). */
export interface MpFrame {
  /** Sequence number. */
  q: number;
  /** Game time since GO (ms). */
  t: number;
  /** sU, unwrapped progress (cm). */
  s: number;
  /** Lateral offset (cm). */
  d: number;
  /** Flight height over the visual road surface (cm). */
  h: number;
  /** Heading θ (1e-4 rad). */
  y: number;
  /** ds/dt, dd/dt, dh/dt (cm/s). */
  vs: number;
  vd: number;
  vy: number;
  /** Flags (FRAME_FLAG). */
  f: number;
  /** Outcome code (OUTCOME_CODES index). */
  o: number;
  /** HP left (survival only). */
  hp?: number;
}

/** A frame in game units. */
export interface FrameState {
  seq: number;
  /** s since GO. */
  t: number;
  sU: number;
  d: number;
  h: number;
  yaw: number;
  vs: number;
  vd: number;
  vy: number;
  drifting: boolean;
  /** Drift direction (+1 right, −1 left; meaningful while drifting). */
  driftDir: -1 | 1;
  brake: boolean;
  mtLevel: number;
  boost: boolean;
  airborne: boolean;
  wrongWay: boolean;
  outcome: MpOutcome;
  /** null outside survival. */
  hp: number | null;
}

export const FRAME_FLAG = {
  DRIFT: 1, // bit0
  DRIFT_RIGHT: 2, // bit1
  BRAKE: 4, // bit2
  MT_SHIFT: 3, // bits 3–4
  MT_MASK: 0b11000,
  BOOST: 32, // bit5
  AIR: 64, // bit6
  WRONG_WAY: 128, // bit7
};

export function createFrameState(): FrameState {
  return {
    seq: 0,
    t: 0,
    sU: 0,
    d: 0,
    h: 0,
    yaw: 0,
    vs: 0,
    vd: 0,
    vy: 0,
    drifting: false,
    driftDir: 1,
    brake: false,
    mtLevel: 0,
    boost: false,
    airborne: false,
    wrongWay: false,
    outcome: 'running',
    hp: null,
  };
}

export function createFrame(): MpFrame {
  return { q: 0, t: 0, s: 0, d: 0, h: 0, y: 0, vs: 0, vd: 0, vy: 0, f: 0, o: 0 };
}

export function copyFrameState(src: FrameState, out: FrameState): FrameState {
  Object.assign(out, src);
  return out;
}

const TAU = Math.PI * 2;

/** θ wrapped to (−π, π]. */
function wrapYaw(a: number): number {
  let r = a % TAU;
  if (r <= -Math.PI) r += TAU;
  else if (r > Math.PI) r -= TAU;
  return r;
}

export function frameFlags(st: FrameState): number {
  return (
    (st.drifting ? FRAME_FLAG.DRIFT : 0) |
    (st.driftDir > 0 ? FRAME_FLAG.DRIFT_RIGHT : 0) |
    (st.brake ? FRAME_FLAG.BRAKE : 0) |
    ((st.mtLevel & 3) << FRAME_FLAG.MT_SHIFT) |
    (st.boost ? FRAME_FLAG.BOOST : 0) |
    (st.airborne ? FRAME_FLAG.AIR : 0) |
    (st.wrongWay ? FRAME_FLAG.WRONG_WAY : 0)
  );
}

/** Quantize into `out` (reused by the sender: no allocation per frame). */
export function encodeFrame(st: FrameState, out: MpFrame = createFrame()): MpFrame {
  out.q = st.seq | 0;
  out.t = Math.round(st.t * 1000);
  out.s = Math.round(st.sU * 100);
  out.d = Math.round(st.d * 100);
  out.h = Math.round(st.h * 100);
  out.y = Math.round(wrapYaw(st.yaw) * 1e4);
  out.vs = Math.round(st.vs * 100);
  out.vd = Math.round(st.vd * 100);
  out.vy = Math.round(st.vy * 100);
  out.f = frameFlags(st);
  out.o = Math.max(0, OUTCOME_CODES.indexOf(st.outcome));
  if (st.hp === null) delete out.hp;
  else out.hp = st.hp | 0;
  return out;
}

const int = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Back to game units; null for a malformed frame (anything can be in the database). */
export function decodeFrame(raw: unknown, out: FrameState = createFrameState()): FrameState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const keys = ['q', 't', 's', 'd', 'h', 'y', 'vs', 'vd', 'vy', 'f', 'o'] as const;
  for (const k of keys) if (!int(r[k])) return null;
  const f = r.f as number;
  const o = OUTCOME_CODES[r.o as number];
  if (!o) return null;
  out.seq = r.q as number;
  out.t = (r.t as number) / 1000;
  out.sU = (r.s as number) / 100;
  out.d = (r.d as number) / 100;
  out.h = (r.h as number) / 100;
  out.yaw = (r.y as number) / 1e4;
  out.vs = (r.vs as number) / 100;
  out.vd = (r.vd as number) / 100;
  out.vy = (r.vy as number) / 100;
  out.drifting = (f & FRAME_FLAG.DRIFT) !== 0;
  out.driftDir = (f & FRAME_FLAG.DRIFT_RIGHT) !== 0 ? 1 : -1;
  out.brake = (f & FRAME_FLAG.BRAKE) !== 0;
  out.mtLevel = (f & FRAME_FLAG.MT_MASK) >> FRAME_FLAG.MT_SHIFT;
  out.boost = (f & FRAME_FLAG.BOOST) !== 0;
  out.airborne = (f & FRAME_FLAG.AIR) !== 0;
  out.wrongWay = (f & FRAME_FLAG.WRONG_WAY) !== 0;
  out.outcome = o;
  out.hp = int(r.hp) ? r.hp : null;
  return out;
}
