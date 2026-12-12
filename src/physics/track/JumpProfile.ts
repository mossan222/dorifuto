// Course jump shapes (SPEC 11.2), shared by the airborne logic and the renderer: the ramp height before
// each lip, the lowered landing deck of a step-down (drop), and a swept lip-crossing test on the
// unwrapped progress sU. Pure TS; the flat physics never feels the ramp (visual height only).
// v1.3 (SPEC 13): gap jumps — no road over (lip, gapEnd), the far deck −drop lower.
import { GAP, JUMP } from '../../config/jump';
import type { JumpDef } from '../../courses/CourseTypes';
import { DEG } from '../math2d';
import type { Track } from './Track';

/** A jump with every default filled in. */
export interface JumpSpec {
  /** Lip (take-off) position, course s. */
  s: number;
  rampLength: number;
  lipHeight: number;
  /** Launch angle (rad). */
  angle: number;
  drop: number;
  fence: boolean;
  /** v1.3: 'gap' = no road over (s, s + gap). */
  kind: 'kicker' | 'gap';
  /** Gap length (m), 0 for a kicker. */
  gap: number;
}

export function jumpSpec(j: JumpDef, cfg = JUMP, gcfg = GAP): JumpSpec {
  if (j.kind === 'gap') {
    return {
      s: j.s,
      rampLength: j.rampLength ?? gcfg.GAP_RAMP_LENGTH,
      lipHeight: j.lipHeight ?? gcfg.GAP_LIP_HEIGHT,
      angle: (j.angle ?? gcfg.GAP_ANGLE) * DEG,
      drop: j.drop ?? gcfg.GAP_DROP,
      fence: false, // nothing over a gap holds the car (fence: true is a data error, SPEC 2.8-10)
      kind: 'gap',
      gap: j.gap ?? 0,
    };
  }
  return {
    s: j.s,
    rampLength: j.rampLength ?? cfg.JUMP_RAMP_LENGTH,
    lipHeight: j.lipHeight ?? cfg.JUMP_LIP_HEIGHT,
    angle: (j.angle ?? cfg.JUMP_ANGLE) * DEG,
    drop: j.drop ?? 0,
    fence: j.fence ?? false,
    kind: 'kicker',
    gap: 0,
  };
}

/** A gap jump's derived numbers (SPEC 13.1 / 13.2 / 13.5). */
export interface GapSpec {
  /** Index into JumpProfile.jumps. */
  index: number;
  /** Lip (course s) and the far deck edge lip + gap. */
  lip: number;
  gapEnd: number;
  gap: number;
  /** Take-off speed (m/s) that just reaches the far edge / lands GAP_LAND_MARGIN past it (no drag). */
  vMin: number;
  vRec: number;
  /** The same in km/h rounded up to GAP_SPEED_ROUND (display). */
  vMinKmh: number;
  vRecKmh: number;
  /** Traffic closed window [lip − GAP_TRAFFIC_BEFORE, gapEnd + GAP_TRAFFIC_AFTER] (course s, not wrapped). */
  closeFrom: number;
  closeTo: number;
}

/**
 * Flight of a car leaving the lip at vT (m/s along the track): time to land and distance (drop
 * included), with no drag. Used for the landing-zone strip and the tests.
 */
export function flight(j: JumpSpec, vT: number, g = JUMP.JUMP_GRAVITY): { time: number; distance: number; apex: number } {
  const vy = vT * Math.sin(j.angle);
  const h0 = j.lipHeight + j.drop;
  const time = (vy + Math.sqrt(vy * vy + 2 * g * h0)) / g;
  return { time, distance: vT * time, apex: j.lipHeight + (vy * vy) / (2 * g) };
}

/** Take-off speed whose drag-free flight covers `dist` m (bisection on the monotonic flight()). */
export function speedForDistance(j: JumpSpec, dist: number, g = JUMP.JUMP_GRAVITY): number {
  let lo = 0;
  let hi = 200;
  for (let k = 0; k < 60; k++) {
    const m = (lo + hi) / 2;
    if (flight(j, m, g).distance < dist) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/** m/s → km/h rounded up to `step` km/h (display, SPEC 13.2). */
export function kmhRoundedUp(v: number, step = GAP.GAP_SPEED_ROUND): number {
  return Math.ceil((v * 3.6) / step - 1e-9) * step;
}

export class JumpProfile {
  readonly jumps: JumpSpec[];
  /** The gap jumps only, in jump order (GapSpec.index → jumps). */
  readonly gaps: GapSpec[];

  constructor(
    defs: readonly JumpDef[] | undefined,
    private readonly track: Track,
    private readonly cfg = JUMP,
    private readonly gcfg = GAP,
  ) {
    this.jumps = (defs ?? []).map((j) => jumpSpec(j, cfg, gcfg));
    this.gaps = [];
    this.jumps.forEach((j, index) => {
      if (j.kind !== 'gap') return;
      const vMin = speedForDistance(j, j.gap, cfg.JUMP_GRAVITY);
      const vRec = speedForDistance(j, j.gap + gcfg.GAP_LAND_MARGIN, cfg.JUMP_GRAVITY);
      this.gaps.push({
        index,
        lip: j.s,
        gapEnd: j.s + j.gap,
        gap: j.gap,
        vMin,
        vRec,
        vMinKmh: kmhRoundedUp(vMin, gcfg.GAP_SPEED_ROUND),
        vRecKmh: kmhRoundedUp(vRec, gcfg.GAP_SPEED_ROUND),
        closeFrom: j.s - gcfg.GAP_TRAFFIC_BEFORE,
        closeTo: j.s + j.gap + gcfg.GAP_TRAFFIC_AFTER,
      });
    });
  }

  get count(): number {
    return this.jumps.length;
  }

  /** Derived numbers of jump i when it is a gap (null for a kicker). */
  gapSpec(i: number): GapSpec | null {
    for (const g of this.gaps) if (g.index === i) return g;
    return null;
  }

  /** Signed distance s − lip (closed tracks: folded to the nearest lap). */
  private rel(s: number, j: JumpSpec): number {
    return this.track.closed ? this.track.deltaS(s, j.s) : s - j.s;
  }

  /** Index of the gap jump whose open gap (lip, gapEnd) contains s, or −1 (SPEC 13.1). */
  gapAt(s: number): number {
    for (let i = 0; i < this.jumps.length; i++) {
      const j = this.jumps[i];
      if (j.kind !== 'gap') continue;
      const r = this.rel(s, j);
      if (r > 0 && r < j.gap) return i;
    }
    return -1;
  }

  /** Ramp height above the deck at s (0 outside every ramp). */
  rampHeight(s: number): number {
    for (const j of this.jumps) {
      const r = this.rel(s, j);
      if (r >= -j.rampLength && r <= 0) return (j.lipHeight * (r + j.rampLength)) / j.rampLength;
    }
    return 0;
  }

  /**
   * Deck height change at s (≤ 0): −drop over JUMP_DROP_FLAT after the lip, then a linear ramp back.
   * Gap jumps: −drop from the lip to gapEnd + GAP_LAND_FLAT (over the gap itself there is no road — tell
   * it apart with gapAt), then the same ramp back.
   */
  deckOffset(s: number): number {
    const c = this.cfg;
    for (const j of this.jumps) {
      if (j.drop <= 0) continue;
      const r = this.rel(s, j);
      if (r < 0) continue;
      const flat = j.kind === 'gap' ? j.gap + this.gcfg.GAP_LAND_FLAT : c.JUMP_DROP_FLAT;
      if (r <= flat) return -j.drop;
      const rec = j.drop / c.JUMP_DROP_RECOVER_GRADE;
      if (r < flat + rec) return -j.drop * (1 - (r - flat) / rec);
    }
    return 0;
  }

  /** Ramp slope (rise / run) at s, 0 off the ramps (visual pitch). */
  rampSlope(s: number): number {
    for (const j of this.jumps) {
      const r = this.rel(s, j);
      if (r >= -j.rampLength && r <= 0) return j.lipHeight / j.rampLength;
    }
    return 0;
  }

  /** Visual road height offset at s (ramp + lowered deck). */
  surface(s: number): number {
    return this.rampHeight(s) + this.deckOffset(s);
  }

  /**
   * Distance ahead (≥ 0) from progress sU to the next lip (closed tracks: wrapped), Infinity if none.
   * `gapOnly`: gap-type lips only (SPEC 13.6).
   */
  distToLip(sU: number, gapOnly = false): number {
    let best = Infinity;
    const L = this.track.length;
    for (const j of this.jumps) {
      if (gapOnly && j.kind !== 'gap') continue;
      const r = this.track.closed ? (((j.s - sU) % L) + L) % L : j.s - sU;
      if (r >= 0 && r < best) best = r;
    }
    return best;
  }

  /** Unwrapped progress of the course position `pos` in (sUPrev, sU], or NaN. */
  private posIn(pos: number, sUPrev: number, sU: number): number {
    if (!this.track.closed) return pos > sUPrev && pos <= sU ? pos : NaN;
    const L = this.track.length;
    const p = pos + Math.ceil((sUPrev - pos) / L) * L;
    const u = p <= sUPrev ? p + L : p;
    return u <= sU ? u : NaN;
  }

  /**
   * Swept take-off test: index of the jump whose lip lies in (sUPrev, sU] (forward only), or −1.
   * `out[0]` receives the share of the step left after the lip (0..1) when given.
   */
  lipCrossed(sUPrev: number, sU: number, out?: number[]): number {
    if (sU <= sUPrev) return -1;
    for (let i = 0; i < this.jumps.length; i++) {
      const u = this.posIn(this.jumps[i].s, sUPrev, sU);
      if (u === u) {
        if (out) out[0] = (sU - u) / (sU - sUPrev);
        return i;
      }
    }
    return -1;
  }

  /**
   * Swept far-edge test (SPEC 13.3): index of the gap jump whose gapEnd lies in (sUPrev, sU] (forward
   * only), or −1. `out[0]` receives the share of the step left after the edge (0..1) when given.
   */
  gapEndCrossed(sUPrev: number, sU: number, out?: number[]): number {
    if (sU <= sUPrev) return -1;
    for (let i = 0; i < this.jumps.length; i++) {
      const j = this.jumps[i];
      if (j.kind !== 'gap') continue;
      const u = this.posIn(j.s + j.gap, sUPrev, sU);
      if (u === u) {
        if (out) out[0] = (sU - u) / (sU - sUPrev);
        return i;
      }
    }
    return -1;
  }

  /** Index of the gap jump whose point `ahead` m before its lip lies in (sUPrev, sU] (forward only), or −1. */
  gapWarnCrossed(sUPrev: number, sU: number, ahead: number): number {
    if (sU <= sUPrev) return -1;
    for (let i = 0; i < this.jumps.length; i++) {
      const j = this.jumps[i];
      if (j.kind !== 'gap') continue;
      const u = this.posIn(this.track.closed ? this.track.wrapS(j.s - ahead) : j.s - ahead, sUPrev, sU);
      if (u === u) return i;
    }
    return -1;
  }

  /**
   * Height of a car that is not simulated in the air (traffic, ghost-less views) at s driving at v
   * (m/s along the track): on the ramp the ramp height, after a lip the same parabola as the player's
   * (visual only), otherwise the deck offset.
   */
  visualLift(s: number, v: number): number {
    const c = this.cfg;
    for (const j of this.jumps) {
      const r = this.rel(s, j);
      if (r >= -j.rampLength && r <= 0) return (j.lipHeight * (r + j.rampLength)) / j.rampLength;
      if (r > 0 && v >= c.JUMP_MIN_SPEED && r < v * 3) {
        const t = r / v;
        const h = j.lipHeight + v * Math.sin(j.angle) * t - 0.5 * c.JUMP_GRAVITY * t * t;
        const deck = this.deckOffset(s);
        if (h > deck) return h;
      }
    }
    return this.deckOffset(s);
  }
}
