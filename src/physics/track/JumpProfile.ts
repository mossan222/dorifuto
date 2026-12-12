// Course jump shapes (SPEC 11.2), shared by the airborne logic and the renderer: the ramp height before
// each lip, the lowered landing deck of a step-down (drop), and a swept lip-crossing test on the
// unwrapped progress sU. Pure TS; the flat physics never feels the ramp (visual height only).
import { JUMP } from '../../config/jump';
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
}

export function jumpSpec(j: JumpDef, cfg = JUMP): JumpSpec {
  return {
    s: j.s,
    rampLength: j.rampLength ?? cfg.JUMP_RAMP_LENGTH,
    lipHeight: j.lipHeight ?? cfg.JUMP_LIP_HEIGHT,
    angle: (j.angle ?? cfg.JUMP_ANGLE) * DEG,
    drop: j.drop ?? 0,
    fence: j.fence ?? false,
  };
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

export class JumpProfile {
  readonly jumps: JumpSpec[];

  constructor(
    defs: readonly JumpDef[] | undefined,
    private readonly track: Track,
    private readonly cfg = JUMP,
  ) {
    this.jumps = (defs ?? []).map((j) => jumpSpec(j, cfg));
  }

  get count(): number {
    return this.jumps.length;
  }

  /** Signed distance s − lip (closed tracks: folded to the nearest lap). */
  private rel(s: number, j: JumpSpec): number {
    return this.track.closed ? this.track.deltaS(s, j.s) : s - j.s;
  }

  /** Ramp height above the deck at s (0 outside every ramp). */
  rampHeight(s: number): number {
    for (const j of this.jumps) {
      const r = this.rel(s, j);
      if (r >= -j.rampLength && r <= 0) return (j.lipHeight * (r + j.rampLength)) / j.rampLength;
    }
    return 0;
  }

  /** Deck height change at s (≤ 0): −drop over JUMP_DROP_FLAT after the lip, then a linear ramp back. */
  deckOffset(s: number): number {
    const c = this.cfg;
    for (const j of this.jumps) {
      if (j.drop <= 0) continue;
      const r = this.rel(s, j);
      if (r < 0) continue;
      if (r <= c.JUMP_DROP_FLAT) return -j.drop;
      const rec = j.drop / c.JUMP_DROP_RECOVER_GRADE;
      if (r < c.JUMP_DROP_FLAT + rec) return -j.drop * (1 - (r - c.JUMP_DROP_FLAT) / rec);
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

  /** Distance ahead (≥ 0) from progress sU to the next lip (closed tracks: wrapped), Infinity if none. */
  distToLip(sU: number): number {
    let best = Infinity;
    const L = this.track.length;
    for (const j of this.jumps) {
      const r = this.track.closed ? (((j.s - sU) % L) + L) % L : j.s - sU;
      if (r >= 0 && r < best) best = r;
    }
    return best;
  }

  /** Unwrapped progress of jump i's lip in (sUPrev, sU], or NaN. */
  private lipIn(j: JumpSpec, sUPrev: number, sU: number): number {
    if (!this.track.closed) return j.s > sUPrev && j.s <= sU ? j.s : NaN;
    const L = this.track.length;
    const lip = j.s + Math.ceil((sUPrev - j.s) / L) * L;
    const u = lip <= sUPrev ? lip + L : lip;
    return u <= sU ? u : NaN;
  }

  /**
   * Swept take-off test: index of the jump whose lip lies in (sUPrev, sU] (forward only), or −1.
   * `out[0]` receives the share of the step left after the lip (0..1) when given.
   */
  lipCrossed(sUPrev: number, sU: number, out?: number[]): number {
    if (sU <= sUPrev) return -1;
    for (let i = 0; i < this.jumps.length; i++) {
      const u = this.lipIn(this.jumps[i], sUPrev, sU);
      if (u === u) {
        if (out) out[0] = (sU - u) / (sU - sUPrev);
        return i;
      }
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
