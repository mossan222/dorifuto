// Bosozoku, the rare weaving gang (SPEC 11.4). Drawn from its own random stream right after the traffic
// schedule (same seed + course + mode → same result), placed so the reference player catches them around
// sMeet, and made consistent with the traffic: band cars they would run into before t_meet + CLEAR_AFTER
// are removed and the "all lanes blocked" check runs again with the band occupied. Pure TS.
import { BOSOZOKU } from '../config/bosozoku';
import { TRAFFIC, type TrafficConfig } from '../config/traffic';
import type { CourseDef, TrafficCarDef } from '../courses/CourseTypes';
import { lerp, mulberry32 } from '../physics/math2d';
import type { Track } from '../physics/track/Track';
import { occupies, revalidateWalls, scheduleSAt } from './Traffic';

export type BosozokuMode = 'off' | 'on' | 'auto';
export type BosozokuPattern = 'snake' | 'trio';

export interface BosozokuPlan {
  pattern: BosozokuPattern;
  /** Lower lane of the 2-lane band [band, band + 1]. */
  band: number;
  v: number;
  freq: number;
  phase0: number;
  sMeet: number;
  tMeet: number;
  /** The gang cars (s0 / phase per car; ids are given by addBosozoku). */
  cars: TrafficCarDef[];
}

/**
 * The draw (SPEC 11.4). Every random number is drawn in the same order whatever the outcome, so the
 * values never shift with `appear`. Returns null when nobody shows up.
 */
export function planBosozoku(
  course: CourseDef,
  track: Track,
  seed: number,
  mode: BosozokuMode,
  pattern?: BosozokuPattern,
  cfg = BOSOZOKU,
  tcfg: TrafficConfig = TRAFFIC,
): BosozokuPlan | null {
  if (mode === 'off' || track.lanes < 2) return null;
  const rng = mulberry32((seed ^ cfg.BOSO_SALT) >>> 0);
  const rAppear = rng();
  const rPattern = rng();
  const rBand = rng();
  const rV = rng();
  const rFreq = rng();
  const rPhase = rng();
  const rMeet = rng();
  const appear = mode === 'on' || (course.bosozoku != null && rAppear < cfg.BOSO_CHANCE);
  if (!appear) return null;
  const pat: BosozokuPattern = pattern ?? (rPattern < cfg.BOSO_TRIO_RATIO ? 'trio' : 'snake');
  const band = Math.min(track.lanes - 2, Math.floor(rBand * (track.lanes - 1)));
  const v = lerp(cfg.BOSO_SPEED[0], cfg.BOSO_SPEED[1], rV);
  const freq = lerp(cfg.BOSO_FREQ[0], cfg.BOSO_FREQ[1], rFreq);
  const phase0 = rPhase * 2 * Math.PI;
  const goal = course.type === 'lap' ? course.startS + track.length : (course.goalS ?? track.length);
  const range = course.bosozoku?.sRange ?? [course.startS + cfg.ON_AHEAD, goal - cfg.ON_BEFORE_GOAL];
  const sMeet = lerp(range[0], range[1], rMeet);
  const tMeet = (sMeet - course.startS) / tcfg.V_REF;
  const s0 = sMeet - v * tMeet;
  const n = pat === 'trio' ? 3 : 1;
  const cars: TrafficCarDef[] = [];
  for (let k = 0; k < n; k++) {
    const s = s0 - k * cfg.BOSO_TRIO_SPACING;
    cars.push({
      id: 0,
      type: 'bosozoku',
      lane: band,
      s0: track.closed ? track.wrapS(s) : s,
      v,
      weave: { amp: cfg.BOSO_AMP, freq, phase: phase0 - k * cfg.BOSO_TRIO_PHASE },
    });
  }
  return { pattern: pat, band, v, freq, phase0, sMeet, tMeet, cars };
}

/**
 * Debug (SPEC 9.6 暴走族を今すぐ出す): the same gang moved so that its lead car is `ahead` m in front of
 * progress sU at world time t (trio cars keep BOSO_TRIO_SPACING behind it). t_meet becomes the time the
 * reference player (V_REF) catches it, which sets the band clearing window of addBosozoku.
 */
export function placeBosozokuAhead(
  plan: BosozokuPlan,
  track: Track,
  sU: number,
  t: number,
  ahead: number,
  cfg = BOSOZOKU,
  tcfg: TrafficConfig = TRAFFIC,
): BosozokuPlan {
  const front = sU + ahead;
  const tMeet = t + ahead / Math.max(1, tcfg.V_REF - plan.v);
  const s0 = front - plan.v * t;
  const cars = plan.cars.map((c, k) => {
    const s = s0 - k * cfg.BOSO_TRIO_SPACING;
    return { ...c, s0: track.closed ? track.wrapS(s) : s, weave: { ...c.weave! } };
  });
  return { ...plan, sMeet: front + plan.v * (tMeet - t), tMeet, cars };
}

/**
 * The traffic with the gang added (a new array; `traffic` is not modified). 1: ordinary cars on the band
 * lanes (changing in / out included) that come within BOSO_CLEAR of a gang car at any t ∈ [0, t_meet +
 * CLEAR_AFTER] are removed; 2: the wall check runs again with the band occupied (ordinary cars only).
 */
export function addBosozoku(
  traffic: readonly TrafficCarDef[],
  plan: BosozokuPlan,
  course: CourseDef,
  track: Track,
  cfg = BOSOZOKU,
  tcfg: TrafficConfig = TRAFFIC,
): TrafficCarDef[] {
  const steps = Math.floor((plan.tMeet + cfg.BOSO_CLEAR_AFTER) / tcfg.VALIDATE_DT + 1e-9);
  const dist = (a: number, b: number) => Math.abs(track.closed ? track.deltaS(a, b) : a - b);
  const kept: TrafficCarDef[] = [];
  for (const c of traffic) {
    let hit = false;
    for (let k = 0; k <= steps && !hit; k++) {
      const t = k * tcfg.VALIDATE_DT;
      if (!occupies(c, plan.band, t) && !occupies(c, plan.band + 1, t)) continue;
      const a = scheduleSAt(track, c, t, tcfg);
      if (!a.active) continue;
      for (const b of plan.cars) {
        const q = scheduleSAt(track, b, t, tcfg);
        if (q.active && dist(a.s, q.s) < cfg.BOSO_CLEAR) {
          hit = true;
          break;
        }
      }
    }
    if (!hit) kept.push({ ...c, change: c.change ? { ...c.change } : undefined });
  }
  let id = kept.reduce((m, c) => Math.max(m, c.id), -1) + 1;
  for (const b of plan.cars) kept.push({ ...b, id: id++, weave: { ...b.weave! } });
  revalidateWalls(kept, course, track, tcfg);
  return kept;
}
