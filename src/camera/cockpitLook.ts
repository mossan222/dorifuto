// First-person cockpit camera math (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.3–2.6). Pure TS (no three.js):
// screen layout per viewport, the gaze follow (slide / steer / road look-ahead, clamped, rate limited),
// horizon stabilisation and the head offset spring. Tested in tests/cockpitLook.test.ts.
import { COCKPIT, type CockpitStyle, type CockpitStyleId } from '../config/cockpit';
import { TUNING } from '../config/tuning';
import { clamp, DEG, lerp, smoothstep01, wrapPi } from '../physics/math2d';

export type CockpitConfig = typeof COCKPIT;

export function cockpitStyle(id: CockpitStyleId, cfg: CockpitConfig = COCKPIT): CockpitStyle {
  return cfg.styles[id] ?? cfg.styles.sport;
}

// ---------------------------------------------------------------- geometry of the view

/** Angle (rad, > 0 = below the eye) of the windshield base seen from the eye: the lowest outside view. */
export function windshieldAngle(st: CockpitStyle): number {
  const { eye, cabin } = st;
  return Math.atan2(eye.y - cabin.baseY, cabin.baseZ - eye.z);
}

/** Windshield z at height y (the glass plane, body-local). */
export function windshieldZ(st: CockpitStyle, y: number): number {
  const c = st.cabin;
  return c.baseZ + ((c.topZ - c.baseZ) * (y - c.baseY)) / (c.topY - c.baseY);
}

/**
 * v1.7 windshield drops (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.3 R-4): the inner face of the windshield, moved
 * `inset` along the glass normal into the cabin. Body-local [x, y, z] in the order bottom-left, bottom-right,
 * top-right, top-left as the driver sees it (driver's left = +x).
 */
export function glassCorners(st: CockpitStyle, inset: number): [number, number, number][] {
  const c = st.cabin;
  const gy = c.topY - c.baseY;
  const gz = c.topZ - c.baseZ;
  const gl = Math.hypot(gy, gz);
  // the glass leans back: its inward normal points back (−z) and down (as cockpitInterior onGlass)
  const ny = gz / gl;
  const nz = -(gy / gl);
  const on = (x: number, y: number, z: number): [number, number, number] => [x, y + ny * inset, z + nz * inset];
  return [on(c.hwB, c.baseY, c.baseZ), on(-c.hwB, c.baseY, c.baseZ), on(-c.hwT, c.topY, c.topZ), on(c.hwT, c.topY, c.topZ)];
}

/** Dash lip (body-local z, y): on the sight line to the windshield base, so the dash top is never seen. */
export function dashLip(st: CockpitStyle, cfg: CockpitConfig = COCKPIT): { z: number; y: number } {
  const back = cfg.interior.DASH_BACK;
  return { z: st.eye.z + back, y: st.eye.y - back * Math.tan(windshieldAngle(st)) };
}

/** Top of the meter hood rear face (body-local z, y): just under the dash sight line. */
export function binnacleTop(st: CockpitStyle, cfg: CockpitConfig = COCKPIT): { z: number; y: number } {
  const i = cfg.interior;
  const a = windshieldAngle(st) + i.BINNACLE_BELOW * DEG;
  return { z: st.eye.z + i.BINNACLE_BACK, y: st.eye.y - i.BINNACLE_BACK * Math.tan(a) };
}

/** Steering wheel centre (body-local) and the top of its rim (tube included). */
export function steeringGeometry(st: CockpitStyle, compact: boolean, cfg: CockpitConfig = COCKPIT): { cz: number; cy: number; topZ: number; topY: number } {
  const i = cfg.interior;
  const cz = st.eye.z + i.STEER_BACK;
  const cy = st.eye.y - i.STEER_DROP - (compact ? i.STEER_COMPACT_DROP : 0);
  const t = i.STEER_TILT * DEG;
  const rr = i.STEER_R + i.STEER_TUBE;
  return { cz, cy, topZ: cz - rr * Math.sin(t), topY: cy + rr * Math.cos(t) };
}

/** Elevation (deg, negative = below the eye) of the highest interior part straight ahead. */
export function interiorTopDeg(st: CockpitStyle, compact: boolean, cfg: CockpitConfig = COCKPIT): number {
  const e = st.eye;
  const elev = (z: number, y: number) => Math.atan2(y - e.y, z - e.z) / DEG;
  const lip = dashLip(st, cfg);
  const bin = binnacleTop(st, cfg);
  const sw = steeringGeometry(st, compact, cfg);
  return Math.max(elev(lip.z, lip.y), elev(bin.z, bin.y), elev(sw.topZ, sw.topY));
}

export interface CockpitLayout {
  /** Vertical FOV (deg). */
  vFov: number;
  /** Camera pitch (deg, negative = down). */
  pitchDeg: number;
  /** Compact profile (phones in landscape). */
  compact: boolean;
  /** Horizon position from the top of the screen (0..1). */
  horizon: number;
  /** Interior share of the screen height from the bottom (0..1). */
  share: number;
}

/** Screen position from the top (0..1) of a point at elevation `elevDeg` straight ahead. */
export function screenFromTop(elevDeg: number, pitchDeg: number, vFov: number): number {
  return (1 - Math.tan((elevDeg - pitchDeg) * DEG) / Math.tan((vFov / 2) * DEG)) / 2;
}

/**
 * Viewport → vertical FOV (from a horizontal target, clamped) and the pitch that puts the interior top at
 * the target share of the screen, within the horizon band (2.3).
 * @param viewportH CSS px
 */
export function cockpitLayout(st: CockpitStyle, aspect: number, viewportH: number, cfg: CockpitConfig = COCKPIT): CockpitLayout {
  const l = cfg.layout;
  const compact = viewportH <= l.COMPACT_MAX_H;
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 16 / 9;
  const vRaw = (2 * Math.atan(Math.tan((l.H_FOV / 2) * DEG) / a)) / DEG;
  const vFov = clamp(vRaw, l.V_FOV_MIN, compact ? l.V_FOV_MAX_COMPACT : l.V_FOV_MAX);
  const t = Math.tan((vFov / 2) * DEG);
  const top = interiorTopDeg(st, compact, cfg);
  const share = compact ? l.SHARE_COMPACT : l.SHARE;
  // the interior top at `share` from the bottom: tan(top − p) = (2·share − 1)·t
  let p = top - Math.atan((2 * share - 1) * t) / DEG;
  const horizonMin = -Math.atan(l.HORIZON_MAX_UP * t) / DEG; // horizon no higher than the band
  p = clamp(p, Math.max(l.PITCH_MIN, horizonMin), l.PITCH_MAX);
  return { vFov, pitchDeg: p, compact, horizon: screenFromTop(0, p, vFov), share: 1 - screenFromTop(top, p, vFov) };
}

// ---------------------------------------------------------------- gaze follow (2.5)

export interface GazeInput {
  heading: number;
  vx: number;
  vz: number;
  /** −1..1 (+ = right). */
  steer: number;
  gripBlend: number;
  reverse: boolean;
  /** Road direction ahead (track ψ at s + ROAD_AHEAD), or null. */
  roadPsi: number | null;
}

export interface GazeState {
  /** Gaze yaw relative to the car heading (rad, + = left like heading). */
  delta: number;
  /** rad/s */
  rate: number;
  /** Last target (rad), for the debug view. */
  target: number;
}

export function createGazeState(): GazeState {
  return { delta: 0, rate: 0, target: 0 };
}

export function resetGaze(g: GazeState): void {
  g.delta = g.rate = g.target = 0;
}

/** Gaze target (rad): slide angle share + steer look-ahead + road ahead, clamped to ±MAX. */
export function gazeTarget(inp: GazeInput, cfg: CockpitConfig = COCKPIT): number {
  const c = cfg.gaze;
  const speed = Math.hypot(inp.vx, inp.vz);
  const beta = speed > 1e-6 ? wrapPi(Math.atan2(inp.vx, inp.vz) - inp.heading) : 0;
  const spin = 1 - smoothstep01((Math.abs(beta) / DEG - c.SPIN_FROM) / (c.SPIN_TO - c.SPIN_FROM));
  const ws = smoothstep01((speed - c.SPEED_FROM) / (c.SPEED_TO - c.SPEED_FROM)) * (inp.reverse ? 0 : 1) * spin;
  const slip = c.K_SLIP * clamp(beta, -c.SLIP_CLAMP * DEG, c.SLIP_CLAMP * DEG) * ws;
  // steer +1 = right; the heading grows to the left → a right turn-in looks right (negative)
  const steer = -c.K_STEER * clamp(inp.steer, -1, 1) * TUNING.STEER_MAX_LOW * DEG;
  const road = inp.roadPsi === null ? 0 : c.K_ROAD * clamp(wrapPi(inp.roadPsi - inp.heading), -c.ROAD_CLAMP * DEG, c.ROAD_CLAMP * DEG) * ws;
  return clamp(slip + steer + road, -c.MAX * DEG, c.MAX * DEG);
}

const GAZE_SUBSTEP = 1 / 120;

/**
 * Advance the gaze: critically damped spring toward the target (ω by grip), angular speed ≤ MAX_RATE,
 * angle within ±MAX. Returns the new delta (rad).
 */
export function cockpitGaze(inp: GazeInput, g: GazeState, dt: number, cfg: CockpitConfig = COCKPIT): number {
  const c = cfg.gaze;
  const tgt = gazeTarget(inp, cfg);
  g.target = tgt;
  if (!(dt > 0)) return g.delta;
  const w = lerp(c.OMEGA_DRIFT, c.OMEGA_GRIP, clamp(inp.gripBlend, 0, 1));
  const maxRate = c.MAX_RATE * DEG;
  const max = c.MAX * DEG;
  const n = Math.max(1, Math.ceil(dt / GAZE_SUBSTEP - 1e-9));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    g.rate += (w * w * (tgt - g.delta) - 2 * w * g.rate) * h;
    g.rate = clamp(g.rate, -maxRate, maxRate);
    g.delta += g.rate * h;
    if (g.delta > max || g.delta < -max) {
      g.delta = clamp(g.delta, -max, max);
      g.rate = 0;
    }
  }
  return g.delta;
}

// ---------------------------------------------------------------- attitude (2.4)

/** Camera rotation.x (car frame, + = nose down) from the road / body / jump pitch and the layout pitch. */
export function cockpitPitch(roadPitch: number, bodyPitch: number, airPitch: number, layoutPitchDeg: number, cfg: CockpitConfig = COCKPIT): number {
  const a = cfg.attitude;
  return roadPitch * a.ROAD_PITCH + bodyPitch * a.BODY_PITCH + airPitch * a.AIR_PITCH - layoutPitchDeg * DEG;
}

/** Camera roll (car frame rotation.z): about a third of the bank and the body roll (horizon held level). */
export function cockpitRoll(bank: number, bodyRoll: number, cfg: CockpitConfig = COCKPIT): number {
  const a = cfg.attitude;
  return bank * a.BANK + bodyRoll * a.BODY_ROLL;
}

// ---------------------------------------------------------------- head spring (2.6)

interface Axis {
  p: number;
  v: number;
}

/**
 * Head offset (body-local m): damped springs per axis kicked by landings (y), contacts (x) and boosts (z),
 * plus a lean against the smoothed accelerations; the total stays within MAX.
 */
export class HeadSpring {
  readonly offset = { x: 0, y: 0, z: 0 };
  private readonly ax: Axis = { p: 0, v: 0 };
  private readonly ay: Axis = { p: 0, v: 0 };
  private readonly az: Axis = { p: 0, v: 0 };
  private aLat = 0;
  private aLong = 0;
  private lastLat = 0;
  private lastLong = 0;
  private primed = false;

  constructor(private cfg: CockpitConfig = COCKPIT) {}

  reset(): void {
    this.ax.p = this.ax.v = this.ay.p = this.ay.v = this.az.p = this.az.v = 0;
    this.aLat = this.aLong = 0;
    this.primed = false;
    this.offset.x = this.offset.y = this.offset.z = 0;
  }

  /** Jump landing (sev 0..1). */
  land(sev: number): void {
    this.ay.v += this.cfg.head.LAND_V * clamp(sev, 0, 1);
  }

  /** Wall / traffic contact (sev 0..1): the head is thrown against the lateral acceleration. */
  contact(sev: number): void {
    const side = this.aLat > 0 ? -1 : 1;
    this.ax.v += side * this.cfg.head.CONTACT_V * clamp(sev, 0, 1);
  }

  /** Boost: pushed back into the seat. */
  boost(source: string): void {
    this.az.v += this.cfg.head.BOOST_V[source] ?? 0;
  }

  /** Smoothed lateral acceleration (car-local x, m/s²). */
  get lateralAccel(): number {
    return this.aLat;
  }

  /**
   * @param latV car-local lateral velocity (+X = left, m/s)
   * @param longV forward velocity (m/s)
   */
  update(dt: number, latV: number, longV: number): void {
    const h = this.cfg.head;
    if (!(dt > 0)) return;
    if (this.primed) {
      const k = 1 - Math.exp(-h.ACCEL_RATE * dt);
      this.aLat += ((latV - this.lastLat) / dt - this.aLat) * k;
      this.aLong += ((longV - this.lastLong) / dt - this.aLong) * k;
    }
    this.primed = true;
    this.lastLat = latV;
    this.lastLong = longV;
    const n = Math.max(1, Math.ceil(dt * 240 - 1e-9));
    const s = dt / n;
    for (let i = 0; i < n; i++) {
      step(this.ax, h.CONTACT_OMEGA, h.CONTACT_ZETA, s);
      step(this.ay, h.LAND_OMEGA, h.LAND_ZETA, s);
      step(this.az, h.BOOST_OMEGA, h.BOOST_ZETA, s);
    }
    let x = this.ax.p + clamp(-this.aLat * h.LAT_PER_ACCEL, -h.LAT_MAX, h.LAT_MAX);
    let y = this.ay.p;
    let z = this.az.p + clamp(-this.aLong * h.LONG_PER_ACCEL, -h.LONG_MAX, h.LONG_MAX);
    const len = Math.hypot(x, y, z);
    if (len > h.MAX) {
      const k = h.MAX / len;
      x *= k;
      y *= k;
      z *= k;
    }
    this.offset.x = x;
    this.offset.y = y;
    this.offset.z = z;
  }
}

function step(a: Axis, w: number, zeta: number, dt: number): void {
  a.v += (-w * w * a.p - 2 * zeta * w * a.v) * dt;
  a.p += a.v * dt;
}
