// Course definition types (SPEC 2.1). Data only; geometry types come from physics/track.
import type { PathOrigin, PathSeg } from '../physics/track/PathBuilder';
import type { ExtraLaneDef } from '../physics/track/Track';

export type { ExtraLaneDef, PathOrigin, PathSeg };

/** Acceleration gate pad. lanes = 2 covers lane and lane + 1. */
export interface GateDef {
  s: number;
  lane: number;
  lanes?: 1 | 2;
}

/** Per-lane traffic stream (SPEC 4.2). */
export interface LaneStream {
  lane: number;
  speed: number; // m/s
  meet: [number, number]; // m between encounters at V_REF
  truckRatio: number;
}

export interface TrafficCarDef {
  id: number;
  type: 'sedan' | 'van' | 'truck';
  lane: number;
  s0: number;
  v: number;
  /** Lane change: the speed blends from v to toV (default v) with the lateral move (SPEC 4.2). */
  change?: { t: number; toLane: number; dur: number; toV?: number };
}

export interface TrafficDef {
  seed: number;
  streams: LaneStream[];
  laneChangeProb: number;
  handPlaced?: TrafficCarDef[];
}

/** Scenery generation inputs (SPEC 8.5). */
export interface SceneryDef {
  seed: number;
  /** Front-row building density 0..1 (1 − plaza share). */
  frontDensity: number;
}

export interface CourseDef {
  id: string;
  version: number; // bump → PB / ghost invalidated (SPEC 5.6)
  name: string;
  subtitle: string;
  difficulty: 1 | 2 | 3;
  type: 'sprint' | 'lap';
  origin: PathOrigin; // turtle start pose
  path: PathSeg[];
  lanes: 3 | 4;
  extraLanes?: ExtraLaneDef[];
  startS: number;
  startLane: number;
  goalS?: number; // sprint only (lap: goal = one lap = L)
  checkpoints: number[]; // ascending s, excluding the goal
  gates: GateDef[];
  traffic: TrafficDef;
  timeLimit: number; // s, DNF
  medals: { gold: number; silver: number; bronze: number }; // s (provisional)
  scenery: SceneryDef;
}
