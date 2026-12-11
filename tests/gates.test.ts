// Acceleration gates (SPEC 5.1, TASKS 2-7): once per run inside the pad, not on the next lane, no
// skipping at 75 m/s, lap wrap, and the RaceSim boost.
import { describe, expect, it } from 'vitest';
import { BOOST_SOURCES, GATE } from '../src/config/boost';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import type { CourseDef } from '../src/courses/CourseTypes';
import { Gates, gatePad } from '../src/gameplay/Gates';
import { RaceSim } from '../src/gameplay/RaceSim';
import { carSpeed, resetCarState } from '../src/physics/CarPhysics';
import { Track } from '../src/physics/track/Track';
import { MIDTOWN_SOURCE, straightSource } from './fixtures';

const straight = Track.fromSource(straightSource(1000));

function course(gates: CourseDef['gates'], over: Partial<CourseDef> = {}): CourseDef {
  return { ...getCourseById('bayside')!, id: 'gate-test', gates, ...over };
}

/** Drive along at constant speed v (m/s) and lateral d; returns the steps where a gate fired. */
function drive(g: Gates, v: number, d: number, from = 0, to = 600): number[] {
  const fired: number[] = [];
  const ds = v * FIXED_DT;
  for (let s = from; s < to; s += ds) {
    const i = g.update(s, s + ds, d);
    if (i >= 0) fired.push(i);
  }
  return fired;
}

describe('Gates (SPEC 5.1)', () => {
  it('pad geometry: lane centre, width lanes × LANE_WIDTH − 0.4, length 6 m', () => {
    const p = gatePad({ s: 300, lane: 0 }, straight, 30);
    expect(p.d).toBeCloseTo(straight.laneCenter(0), 9);
    const laneW = straight.laneCenter(1) - straight.laneCenter(0);
    expect(p.halfW * 2).toBeCloseTo(laneW - GATE.WIDTH_MARGIN, 9);
    expect(p.halfL * 2).toBe(GATE.LENGTH);
    const two = gatePad({ s: 300, lane: 1, lanes: 2 }, straight, 30);
    expect(two.d).toBeCloseTo((straight.laneCenter(1) + straight.laneCenter(2)) / 2, 9);
    expect(two.halfW * 2).toBeCloseTo(2 * laneW - GATE.WIDTH_MARGIN, 9);
  });

  it('fires once inside the pad, never on the neighbouring lane', () => {
    const g = new Gates(course([{ s: 300, lane: 1 }]), straight);
    expect(drive(g, 45, straight.laneCenter(1))).toEqual([0]);
    expect(g.isHit(0)).toBe(true);
    expect(drive(g, 45, straight.laneCenter(1))).toEqual([]); // once per run
    g.reset();
    expect(drive(g, 45, straight.laneCenter(0))).toEqual([]);
    expect(drive(g, 45, straight.laneCenter(2))).toEqual([]);
    // the pad edge: just inside fires, just outside does not
    const lw = straight.laneCenter(1) - straight.laneCenter(0);
    const half = (lw - GATE.WIDTH_MARGIN) / 2;
    g.reset();
    expect(drive(g, 45, straight.laneCenter(1) + half - 0.01)).toEqual([0]);
    g.reset();
    expect(drive(g, 45, straight.laneCenter(1) + half + 0.01)).toEqual([]);
  });

  it('75 m/s (and even a 20 m step) cannot skip the pad', () => {
    const g = new Gates(course([{ s: 300, lane: 1 }]), straight);
    expect(drive(g, 75, straight.laneCenter(1))).toEqual([0]);
    g.reset();
    expect(g.update(290, 310, straight.laneCenter(1))).toBe(0);
    g.reset();
    expect(g.update(250, 296.9, straight.laneCenter(1))).toBe(-1); // stops short of the pad
  });

  it('every gate of a course fires in order; reset re-arms them', () => {
    const g = new Gates(course([{ s: 200, lane: 0 }, { s: 400, lane: 0 }, { s: 600, lane: 2 }]), straight);
    expect(drive(g, 50, straight.laneCenter(0), 0, 700)).toEqual([0, 1]);
    expect(g.hitCount).toBe(2);
    g.reset();
    expect(g.hitCount).toBe(0);
    expect(drive(g, 50, straight.laneCenter(2), 0, 700)).toEqual([2]);
  });

  it('lap: a pad before startS lies one lap later in progress (sU)', () => {
    const loop = Track.fromSource(MIDTOWN_SOURCE);
    const c = course([{ s: 10, lane: 1 }], { type: 'lap', startS: 0, goalS: undefined });
    const g = new Gates({ ...c, startS: 50 }, loop);
    expect(g.pads[0].sU).toBeCloseTo(10 + loop.length, 9);
    expect(drive(g, 50, loop.laneCenter(1), 50, 50 + loop.length)).toEqual([0]);
  });

  it('RaceSim: crossing a pad applies the gate boost and counts it', () => {
    const base = getCourseById('bayside')!;
    const sim = new RaceSim({ ...base, id: 'gate-sim', gates: [{ s: 100, lane: base.startLane }] }, undefined, {
      traffic: false,
    });
    resetCarState(sim.car, sim.car.x, sim.car.z, sim.car.heading, 40);
    const inp = { throttle: 1, brake: 0, steer: 0, drift: false };
    let firedAt = -1;
    let vBefore = 0;
    for (let i = 0; i < 240 && firedAt < 0; i++) {
      vBefore = carSpeed(sim.car);
      sim.step(inp, FIXED_DT, true);
      if (sim.gateFired === 0) firedAt = i;
    }
    expect(firedAt).toBeGreaterThan(0);
    expect(sim.run.gatesHit).toBe(1);
    expect(sim.boost.source).toBe('gate');
    expect(carSpeed(sim.car) - vBefore).toBeGreaterThan(BOOST_SOURCES.gate.dv - 0.5);
    sim.reset();
    expect(sim.gates.hitCount).toBe(0);
    expect(sim.run.gatesHit).toBe(0);
  });
});
