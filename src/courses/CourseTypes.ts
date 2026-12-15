// Course definition types (SPEC 2.1). Data only; geometry types come from physics/track.
import type { PathOrigin, PathSeg } from '../physics/track/PathBuilder';
import type { ExtraLaneDef } from '../physics/track/Track';
import type { TrackConfig } from '../config/track';

export type { ExtraLaneDef, PathOrigin, PathSeg };

/** Acceleration gate pad. lanes = 2 covers lane and lane + 1. */
export interface GateDef {
  s: number;
  lane: number;
  lanes?: 1 | 2;
}

/** Jump ramp across the full width (SPEC 2.1 / 11.2). Defaults: config/jump.ts. */
export interface JumpDef {
  s: number; // lip (take-off) position
  rampLength?: number; // m
  lipHeight?: number; // m
  angle?: number; // deg, launch angle
  drop?: number; // m: step-down of the landing deck (≤ JUMP_DROP_MAX, 0 on lap courses)
  fence?: boolean; // true = parapets stay solid in the air (no jump course-out). Default false
  /** v1.3 (SPEC 13): 'kicker' (default) or 'gap' = jump over a missing piece of the elevated road. */
  kind?: 'kicker' | 'gap';
  /** v1.3, kind 'gap' only: m from the lip to the far deck edge. */
  gap?: number;
}

/** Section without guard rail on one side (SPEC 2.1 / 11.3). */
export interface HazardDef {
  sStart: number;
  sEnd: number;
  side: 'left' | 'right';
}

/** Where the rare bosozoku encounter may happen (SPEC 2.1 / 11.4). */
export interface BosozokuDef {
  sRange: [number, number];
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
  type: 'sedan' | 'van' | 'truck' | 'bosozoku';
  lane: number;
  s0: number;
  v: number;
  /** Lane change: the speed blends from v to toV (default v) with the lateral move (SPEC 4.2). */
  change?: { t: number; toLane: number; dur: number; toV?: number };
  /**
   * v1.1 bosozoku (SPEC 11.4): weaves over the band [lane, lane + 1] —
   * d(t) = dMid + amp·sin(2π·freq·t + phase), dMid = the middle of the two lanes.
   */
  weave?: { amp: number; freq: number; phase: number };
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
  /** Front-row building density 0..1 (1 − plaza share). Read by the city theme only. */
  frontDensity: number;
  /** SPEC_TOUGE_COURSE 3.1: 'city' (default) = elevated highway + city, 'touge' = mountain road + terrain + forest. */
  theme?: 'city' | 'touge';
  /** SPEC_TOUGE_COURSE 3.5: lighting preset (config/environment.ts). Default 'day'. */
  env?: 'day' | 'night';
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
  lanes: 2 | 3 | 4;
  extraLanes?: ExtraLaneDef[];
  startS: number;
  startLane: number;
  goalS?: number; // sprint only (lap: goal = one lap = L)
  checkpoints: number[]; // ascending s, excluding the goal
  gates: GateDef[];
  jumps?: JumpDef[]; // v1.1
  hazards?: HazardDef[]; // v1.1
  bosozoku?: BosozokuDef | null; // v1.1: omitted / null = no natural encounter
  traffic: TrafficDef;
  timeLimit: number; // s, DNF
  medals: { gold: number; silver: number; bronze: number }; // s (provisional)
  scenery: SceneryDef;
  /**
   * SPEC_TOUGE_COURSE 1.4: TrackConfig overrides of this course (shoulder width, hairpin rules). Applied by
   * Track.fromSource / validateCourse / findHairpins through trackConfigFor(course). Omitted = TRACK.
   */
  track?: Partial<TrackConfig>;
}
