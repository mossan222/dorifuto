// Acceleration gates (SPEC 5.1). Pure TS. A pad covers [s_g − LENGTH/2, s_g + LENGTH/2] along the
// track and its lane(s) across; the player's centre entering it during a step fires the gate once per
// run (a lap run is one lap). The step is tested as the swept interval (sUPrev, sU], so no speed can
// skip a pad.
import { GATE } from '../config/boost';
import { JUMP } from '../config/jump';
import type { CourseDef, GateDef } from '../courses/CourseTypes';
import type { Track } from '../physics/track/Track';

export interface GatePad {
  /** Course data s of the pad centre. */
  s: number;
  /** Unwrapped progress (sU) of the pad centre. */
  sU: number;
  /** Lateral centre of the covered lane(s). */
  d: number;
  /** Half pad width across the track (m). */
  halfW: number;
  /** Half pad length along the track (m). */
  halfL: number;
}

/** Pad geometry of one gate (also used by the view). */
export function gatePad(g: GateDef, track: Track, startS: number, cfg = GATE): GatePad {
  const lanes = g.lanes ?? 1;
  const d = (track.laneCenter(g.lane) + track.laneCenter(g.lane + lanes - 1)) / 2;
  const laneW = track.lanes > 1 ? track.laneCenter(1) - track.laneCenter(0) : 0;
  const sU = track.closed && g.s < startS ? g.s + track.length : g.s;
  return { s: g.s, sU, d, halfW: (lanes * laneW - cfg.WIDTH_MARGIN) / 2, halfL: cfg.LENGTH / 2 };
}

export class Gates {
  readonly pads: GatePad[];
  private readonly hit: boolean[];
  /** Index of the gate fired on the last update, −1 if none. */
  fired = -1;
  hitCount = 0;

  constructor(course: CourseDef, track: Track, cfg = GATE) {
    this.pads = course.gates.map((g) => gatePad(g, track, course.startS, cfg));
    this.hit = this.pads.map(() => false);
  }

  get count(): number {
    return this.pads.length;
  }

  isHit(i: number): boolean {
    return this.hit[i];
  }

  /**
   * Step 15 (SPEC 1.4): progress swept from sUPrev to sU at lateral position d, h m above the deck
   * (a gate does not fire above GATE_MAX_H, SPEC 11.2). Returns the fired gate or −1.
   */
  update(sUPrev: number, sU: number, d: number, h = 0): number {
    this.fired = -1;
    if (h > JUMP.GATE_MAX_H) return -1;
    const lo = Math.min(sUPrev, sU);
    const hi = Math.max(sUPrev, sU);
    for (let i = 0; i < this.pads.length; i++) {
      if (this.hit[i]) continue;
      const p = this.pads[i];
      if (hi < p.sU - p.halfL || lo > p.sU + p.halfL) continue;
      if (Math.abs(d - p.d) > p.halfW) continue;
      this.hit[i] = true;
      this.hitCount++;
      this.fired = i;
      break; // pads are ≥ 150 m apart (SPEC 5.1): at most one per step
    }
    return this.fired;
  }

  reset(): void {
    this.hit.fill(false);
    this.fired = -1;
    this.hitCount = 0;
  }
}
