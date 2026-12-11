// Traffic schedule generation (SPEC 4.2, TASKS 2-2).
import { describe, expect, it } from 'vitest';
import { TRAFFIC } from '../src/config/traffic';
import { getCourseById } from '../src/courses';
import type { CourseDef, TrafficCarDef } from '../src/courses/CourseTypes';
import { courseTrack } from '../src/gameplay/RaceSim';
import { generateTraffic } from '../src/gameplay/Traffic';
import { Track } from '../src/physics/track/Track';
import { MIDTOWN_SOURCE } from './fixtures';

const bayside = getCourseById('bayside')!;
const baysideTrack = courseTrack(bayside);

const STREAMS = bayside.traffic.streams;

/** A lap course on the midtown fixture with bayside's streams (lap wrap / SAFE_BEHIND). */
const lapCourse: CourseDef = {
  ...bayside,
  id: 'test-lap',
  type: 'lap',
  origin: MIDTOWN_SOURCE.origin,
  path: [...MIDTOWN_SOURCE.path],
  extraLanes: [],
  goalS: undefined,
  checkpoints: [],
  startS: 20,
  traffic: { seed: 7, laneChangeProb: 0.3, streams: STREAMS },
};
const lapTrack = Track.fromSource(lapCourse);

function occupies(c: TrafficCarDef, lane: number, t: number): boolean {
  const ch = c.change;
  if (!ch || t < ch.t) return c.lane === lane;
  if (t < ch.t + ch.dur) return c.lane === lane || ch.toLane === lane;
  return ch.toLane === lane;
}

function checkInvariants(course: CourseDef, track: Track, cars: TrafficCarDef[]) {
  const closed = course.type === 'lap';
  const sAt = (c: TrafficCarDef, t: number) => (closed ? track.wrapS(c.s0 + c.v * t) : c.s0 + c.v * t);
  const active = (s: number) => closed || (s >= 0 && s <= track.length - TRAFFIC.OPEN_END_CLEAR);
  const dist = (a: number, b: number) => Math.abs(closed ? track.deltaS(a, b) : a - b);
  let minGap = Infinity;
  for (let k = 0; k * TRAFFIC.VALIDATE_DT <= course.timeLimit + 1e-9; k++) {
    const t = k * TRAFFIC.VALIDATE_DT;
    const live = cars.map((c) => ({ c, s: sAt(c, t) })).filter((x) => active(x.s));
    for (let l = 0; l < track.lanes; l++) {
      const inLane = live.filter((x) => occupies(x.c, l, t));
      for (let i = 0; i < inLane.length; i++)
        for (let j = i + 1; j < inLane.length; j++) minGap = Math.min(minGap, dist(inLane[i].s, inLane[j].s));
    }
    for (const a of live) {
      const near = live.filter((x) => dist(x.s, a.s) <= TRAFFIC.WALL_WINDOW);
      let all = true;
      for (let l = 0; l < track.lanes; l++) all &&= near.some((x) => occupies(x.c, l, t));
      expect(all, `all lanes blocked at t=${t}`).toBe(false);
    }
    if (t <= TRAFFIC.START_CLEAR_TIME + 1e-9) {
      for (const x of live) expect(dist(x.s, course.startS)).toBeGreaterThanOrEqual(TRAFFIC.START_CLEAR_RANGE);
    }
  }
  expect(minGap).toBeGreaterThanOrEqual(TRAFFIC.MIN_GAP);
}

describe('generateTraffic (SPEC 4.2)', () => {
  it('is deterministic: the same seed and course give exactly the same schedule', () => {
    const a = generateTraffic(bayside, baysideTrack);
    const b = generateTraffic(bayside, baysideTrack);
    expect(a.length).toBeGreaterThan(10);
    expect(a).toEqual(b);
    const other = generateTraffic({ ...bayside, traffic: { ...bayside.traffic, seed: 102 } }, baysideTrack);
    expect(other).not.toEqual(a);
  });

  it('places every stream on its lane at its speed, with unique ids and all three types', () => {
    const cars = generateTraffic(bayside, baysideTrack);
    expect(new Set(cars.map((c) => c.id)).size).toBe(cars.length);
    for (const st of STREAMS) {
      const lane = cars.filter((c) => c.lane === st.lane);
      expect(lane.length).toBeGreaterThan(0);
      for (const c of lane) expect(c.v).toBe(st.speed);
    }
    const types = new Set(cars.map((c) => c.type));
    expect(types).toEqual(new Set(['sedan', 'van', 'truck']));
    expect(cars.filter((c) => c.lane === 2 && c.type === 'truck')).toHaveLength(0); // truckRatio 0
    // placement range: past the start safety zone, up to the last car the reference player meets
    for (const c of cars) {
      expect(c.s0).toBeGreaterThan(bayside.startS + TRAFFIC.SAFE_AHEAD);
      expect(c.s0).toBeLessThanOrEqual(bayside.goalS! * (1 - c.v / TRAFFIC.V_REF) + TRAFFIC.END_REF_EXTRA);
    }
  });

  it('sprint: same-lane gap ≥ MIN_GAP, never all lanes blocked, start zone clear (t ∈ [0, timeLimit])', () => {
    const course = { ...bayside, traffic: { ...bayside.traffic, laneChangeProb: 0.5 } };
    checkInvariants(course, baysideTrack, generateTraffic(course, baysideTrack));
  });

  it('lap: the same invariants with wrap-around, and no car just behind the start', () => {
    const cars = generateTraffic(lapCourse, lapTrack);
    expect(cars.length).toBeGreaterThan(5);
    for (const c of cars) {
      expect(c.s0).toBeGreaterThanOrEqual(0);
      expect(c.s0).toBeLessThan(lapTrack.length);
      const behind = lapTrack.deltaS(lapCourse.startS, c.s0);
      expect(behind <= 0 || behind > TRAFFIC.SAFE_BEHIND).toBe(true);
    }
    checkInvariants(lapCourse, lapTrack, cars);
  });

  it('cancels a lane change into an occupied lane and keeps a valid one', () => {
    const course: CourseDef = {
      ...bayside,
      traffic: {
        seed: 1,
        laneChangeProb: 0,
        streams: [],
        handPlaced: [
          { id: 0, type: 'sedan', lane: 0, s0: 400, v: 20, change: { t: 2, toLane: 1, dur: 2.5 } }, // into B
          { id: 0, type: 'van', lane: 1, s0: 410, v: 20 }, // B
          { id: 0, type: 'truck', lane: 2, s0: 700, v: 20, change: { t: 1, toLane: 1, dur: 2.5 } }, // free
        ],
      },
    };
    const cars = generateTraffic(course, baysideTrack);
    expect(cars.map((c) => c.id)).toEqual([0, 1, 2]);
    expect(cars[0].change).toBeUndefined();
    expect(cars[2].change).toEqual({ t: 1, toLane: 1, dur: 2.5 });
    checkInvariants(course, baysideTrack, cars);
  });

  it('removes the highest id of cars that block every lane, and cars in the start zone', () => {
    const course: CourseDef = {
      ...bayside,
      traffic: {
        seed: 1,
        laneChangeProb: 0,
        streams: [],
        handPlaced: [
          { id: 0, type: 'sedan', lane: 0, s0: 600, v: 20 },
          { id: 0, type: 'sedan', lane: 1, s0: 605, v: 20 },
          { id: 0, type: 'sedan', lane: 2, s0: 595, v: 20 }, // completes the wall → removed
          { id: 0, type: 'sedan', lane: 1, s0: 100, v: 20 }, // inside the start zone → removed
        ],
      },
    };
    const cars = generateTraffic(course, baysideTrack);
    expect(cars.map((c) => c.id)).toEqual([0, 1]);
  });
});
