import { describe, expect, it } from 'vitest';
import { AUTOPILOT } from '../src/config/autopilot';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import { autopilot, hazardLanes, laneAt } from '../src/gameplay/Autopilot';
import { createCarState, resetCarState, stepCar, type DriveInput } from '../src/physics/CarPhysics';
import { JumpProfile } from '../src/physics/track/JumpProfile';
import { Track } from '../src/physics/track/Track';
import { TrackTracker } from '../src/physics/track/TrackTracker';
import { straightSource } from './fixtures';

const inp = (): DriveInput => ({ throttle: 0, brake: 0, steer: 0, drift: false });

describe('Autopilot (SPEC 5.8)', () => {
  it('laneAt picks the nearest base lane', () => {
    const t = Track.fromSource(straightSource(600, 3));
    expect(laneAt(t, -3.6)).toBe(0);
    expect(laneAt(t, 0.4)).toBe(1);
    expect(laneAt(t, 9)).toBe(2);
    expect(laneAt(t, -9)).toBe(0);
  });

  it('straight: accelerates to cruise and settles on the lane centre', () => {
    const t = Track.fromSource(straightSource(2000, 3));
    const tr = new TrackTracker(t);
    const car = createCarState();
    const p = t.toWorld(30, 4.6, { x: 0, y: 0, z: 0 }); // between lanes 1 and 2, closer to 2
    resetCarState(car, p.x, p.z, 0, 20);
    tr.reset(30);
    tr.update(car.x, car.z);
    const out = inp();
    for (let i = 0; i < 12 / FIXED_DT; i++) {
      autopilot(car, tr.frame, t, null, out);
      stepCar(car, out, FIXED_DT, TUNING);
      tr.update(car.x, car.z);
    }
    expect(Math.abs(tr.d - t.laneCenter(2))).toBeLessThan(0.1);
    expect(Math.abs(Math.hypot(car.vx, car.vz) - AUTOPILOT.AP_CRUISE)).toBeLessThan(1.5);
  });

  it('a right curve ahead: lower target speed, steering to the right', () => {
    const t = Track.fromSource({
      origin: { x: 0, y: 10, z: 0, heading: 0 },
      path: [
        { kind: 'straight', length: 100 },
        { kind: 'arc', radius: 100, angle: 90 },
        { kind: 'straight', length: 200 },
      ],
      type: 'sprint',
      lanes: 3,
    });
    const tr = new TrackTracker(t);
    const car = createCarState();
    const p = t.toWorld(60, 0, { x: 0, y: 0, z: 0 });
    resetCarState(car, p.x, p.z, 0, 45);
    tr.reset(60);
    tr.update(car.x, car.z);
    const out = inp();
    autopilot(car, tr.frame, t, null, out);
    const vT = Math.sqrt((TUNING.GRIP_LAT_ACCEL * AUTOPILOT.AP_GRIP_MARGIN) / (1 / 100));
    expect(vT).toBeLessThan(45 - 2);
    expect(out.throttle).toBe(0);
    expect(out.brake).toBeGreaterThan(0);
    // in the arc the feed-forward steers right
    const q = t.toWorld(150, 0, { x: 0, y: 0, z: 0 });
    tr.reset(150);
    const f = t.sampleAt(150, tr.frame);
    resetCarState(car, q.x, q.z, f.psi, vT);
    tr.update(car.x, car.z);
    autopilot(car, tr.frame, t, null, out);
    expect(out.steer).toBeGreaterThan(0);
    expect(out.drift).toBe(false);
  });

  it('traffic avoidance: leaves a blocked lane for the freer neighbour (ties → left)', () => {
    const t = Track.fromSource(straightSource(1000, 3));
    const tr = new TrackTracker(t);
    const car = createCarState();
    resetCarState(car, 0, 100, 0, 30);
    tr.reset(100);
    tr.update(car.x, car.z);
    const out = inp();
    autopilot(car, tr.frame, t, [{ sU: 130, lane: 1, v: 20 }], out);
    // centre lane blocked, both sides free → left (lane 0): steer left
    expect(out.steer).toBeLessThan(0);
    autopilot(car, tr.frame, t, [{ sU: 130, lane: 1, v: 20 }, { sU: 140, lane: 0, v: 20 }], out);
    expect(out.steer).toBeGreaterThan(0);
  });

  /** Bot on a 3-lane straight at sU = 100 in lane `lane`, speed v (m/s). */
  function botAt(lane: number, v: number) {
    const t = Track.fromSource(straightSource(1000, 3));
    const tr = new TrackTracker(t);
    const car = createCarState();
    const p = t.toWorld(100, t.laneCenter(lane), { x: 0, y: 0, z: 0 });
    resetCarState(car, p.x, p.z, 0, v);
    tr.reset(100);
    tr.update(car.x, car.z);
    return { t, tr, car };
  }

  it('a neighbour with a car alongside or too little room ahead is not taken', () => {
    const { t, tr, car } = botAt(1, 40);
    const out = inp();
    const ahead = { sU: 130, lane: 1, v: 20 };
    // lane 0: a car alongside (4 m behind); lane 2: a car only 15 m ahead → stay (no steer toward either)
    autopilot(car, tr.frame, t, [ahead, { sU: 96, lane: 0, v: 24 }, { sU: 115, lane: 2, v: 28 }], out);
    expect(Math.abs(out.steer)).toBeLessThan(0.05);
    // the car in lane 0 is AP_SIDE_CLEAR + 1 behind → lane 0 is free again
    autopilot(car, tr.frame, t, [ahead, { sU: 100 - AUTOPILOT.AP_SIDE_CLEAR - 1, lane: 0, v: 24 }, { sU: 115, lane: 2, v: 28 }], out);
    expect(out.steer).toBeLessThan(0);
  });

  it('boxed in: follows the car ahead (brakes when closing in, cruises when far)', () => {
    const { t, tr, car } = botAt(1, 40);
    const out = inp();
    const walls = [
      { sU: 100, lane: 0, v: 24 },
      { sU: 100, lane: 2, v: 28 },
    ];
    autopilot(car, tr.frame, t, [...walls, { sU: 125, lane: 1, v: 20 }], out);
    expect(out.throttle).toBe(0);
    expect(out.brake).toBeGreaterThan(0.5);
    // a car in another lane does not slow the bot
    autopilot(car, tr.frame, t, [{ sU: 125, lane: 2, v: 20 }], out);
    expect(out.brake).toBe(0);
  });

  it('lane change at speed: no overshoot past the target lane (speed-scaled lateral gain)', () => {
    const { t, tr, car } = botAt(1, 46);
    const out = inp();
    let minD = Infinity;
    for (let i = 0; i < 5 / FIXED_DT; i++) {
      const sU = tr.s;
      // a slow car stays 40 m ahead in lane 1 → move to lane 0 (ties → left)
      autopilot(car, tr.frame, t, [{ sU: sU + 40, lane: 1, v: 20 }], out, undefined, undefined, undefined, sU);
      out.throttle = 1; // hold speed for the test (no following)
      out.brake = 0;
      stepCar(car, out, FIXED_DT, TUNING);
      tr.update(car.x, car.z);
      minD = Math.min(minD, tr.d);
    }
    expect(Math.abs(tr.d - t.laneCenter(0))).toBeLessThan(0.3);
    expect(minD).toBeGreaterThan(t.laneCenter(0) - 0.5);
  });

  it('v1.1 jump: within AP_JUMP_ALIGN_DIST of a lip no lane change and no lateral correction (straight take-off)', () => {
    const { t, tr, car } = botAt(1, 40);
    const out = inp();
    const slow = [{ sU: 130, lane: 1, v: 20 }];
    const near = new JumpProfile([{ s: 100 + AUTOPILOT.AP_JUMP_ALIGN_DIST - 5 }], t);
    const far = new JumpProfile([{ s: 100 + AUTOPILOT.AP_JUMP_ALIGN_DIST + 5 }], t);
    autopilot(car, tr.frame, t, slow, out, undefined, undefined, undefined, 100, far);
    expect(out.steer).toBeLessThan(-0.05); // still free to change lanes
    autopilot(car, tr.frame, t, slow, out, undefined, undefined, undefined, 100, near);
    expect(Math.abs(out.steer)).toBeLessThan(1e-9); // ψdes = 0, heading already along the track
    expect(out.brake).toBeGreaterThan(0); // still follows the car ahead
    expect(near.distToLip(100)).toBeCloseTo(AUTOPILOT.AP_JUMP_ALIGN_DIST - 5, 9);
    expect(near.distToLip(200)).toBe(Infinity); // past the lip (sprint)
  });

  it('v1.3 gap: from AP_GAP_RUNUP before the lip the target is AP_CRUISE, even for an untimed 18 m/s cruise', () => {
    const { t, tr, car } = botAt(1, 20);
    const out = inp();
    const inRunup = new JumpProfile([{ s: 100 + AUTOPILOT.AP_GAP_RUNUP - 5, kind: 'gap', gap: 40 }], t);
    const before = new JumpProfile([{ s: 100 + AUTOPILOT.AP_GAP_RUNUP + 5, kind: 'gap', gap: 40 }], t);
    const kicker = new JumpProfile([{ s: 100 + AUTOPILOT.AP_GAP_RUNUP - 5 }], t);
    autopilot(car, tr.frame, t, null, out, 18, undefined, undefined, 100, before);
    expect(out.throttle).toBe(0); // 20 m/s > 18: no throttle
    autopilot(car, tr.frame, t, null, out, 18, undefined, undefined, 100, kicker);
    expect(out.throttle).toBe(0); // kickers do not change the cruise
    autopilot(car, tr.frame, t, null, out, 18, undefined, undefined, 100, inRunup);
    expect(out.throttle).toBe(1); // full run-up to AP_CRUISE
    expect(out.brake).toBe(0);
  });

  it('v1.3 gap: within AP_GAP_ALIGN_DIST (> the kicker 60 m) no lane change and ψdes = 0', () => {
    const { t, tr, car } = botAt(1, 40);
    const out = inp();
    const slow = [{ sU: 130, lane: 1, v: 20 }];
    const near = new JumpProfile([{ s: 100 + AUTOPILOT.AP_GAP_ALIGN_DIST - 5, kind: 'gap', gap: 40 }], t);
    const far = new JumpProfile([{ s: 100 + AUTOPILOT.AP_GAP_ALIGN_DIST + 5, kind: 'gap', gap: 40 }], t);
    const kicker = new JumpProfile([{ s: 100 + AUTOPILOT.AP_GAP_ALIGN_DIST - 5 }], t);
    expect(AUTOPILOT.AP_GAP_ALIGN_DIST).toBeGreaterThan(AUTOPILOT.AP_JUMP_ALIGN_DIST);
    autopilot(car, tr.frame, t, slow, out, undefined, undefined, undefined, 100, far);
    expect(out.steer).toBeLessThan(-0.05); // free to change lanes
    autopilot(car, tr.frame, t, slow, out, undefined, undefined, undefined, 100, kicker);
    expect(out.steer).toBeLessThan(-0.05); // a kicker that far away does not hold it yet
    autopilot(car, tr.frame, t, slow, out, undefined, undefined, undefined, 100, near);
    expect(Math.abs(out.steer)).toBeLessThan(1e-9);
  });

  it('v1.1 bosozoku: the band lanes are never taken; on the band the bot leaves only for a free lane', () => {
    const band = (lo: number, sU: number) => [
      { sU, lane: lo, v: 35, boso: true },
      { sU, lane: lo + 1, v: 35, boso: true },
    ];
    const out = inp();
    // in lane 2 behind a slow car, band [0, 1] ahead: lane 1 is not an escape → stay and follow
    let b = botAt(2, 40);
    autopilot(b.car, b.tr.frame, b.t, [{ sU: 130, lane: 2, v: 20 }, ...band(0, 180)], out);
    expect(Math.abs(b.car.heading)).toBe(0);
    expect(Math.abs(out.steer)).toBeLessThan(0.05);
    expect(out.brake).toBeGreaterThan(0);
    // on the band [1, 2]: lane 0 is free → steer left
    b = botAt(1, 40);
    autopilot(b.car, b.tr.frame, b.t, band(1, 190), out);
    expect(out.steer).toBeLessThan(-0.05);
    // on lane 0 of the band [0, 1]: cross lane 1 to the free lane 2 → steer right
    b = botAt(0, 40);
    autopilot(b.car, b.tr.frame, b.t, band(0, 190), out);
    expect(out.steer).toBeGreaterThan(0.05);
    // … but not into lane 2 with a slow car 40 m ahead (< AP_AVOID_DIST): stay on the band and follow
    autopilot(b.car, b.tr.frame, b.t, [...band(0, 190), { sU: 140, lane: 2, v: 18 }], out);
    expect(Math.abs(out.steer)).toBeLessThan(0.05);
  });

  it('v1.1 hazard: the outermost lane on the hazard side is left from AP_HAZARD_LEAD before the section', () => {
    const t = Track.fromSource({ ...straightSource(1000, 3), hazards: [{ sStart: 300, sEnd: 380, side: 'left' }] });
    expect(hazardLanes(t, 300 - AUTOPILOT.AP_HAZARD_LEAD - 15)).toBe(0);
    expect(hazardLanes(t, 300 - AUTOPILOT.AP_HAZARD_LEAD + 5)).toBe(1); // lane 0
    expect(hazardLanes(t, 350)).toBe(1);
    expect(hazardLanes(t, 390)).toBe(0);
    const right = Track.fromSource({ ...straightSource(1000, 3), hazards: [{ sStart: 300, sEnd: 380, side: 'right' }] });
    expect(hazardLanes(right, 350)).toBe(1 << 2);
    // bot in lane 0 at s 200 (hazard 100 m ahead), no traffic: moves inward (steer right)
    const tr = new TrackTracker(t);
    const car = createCarState();
    const p = t.toWorld(200, t.laneCenter(0), { x: 0, y: 0, z: 0 });
    resetCarState(car, p.x, p.z, 0, 40);
    tr.reset(200, t.laneCenter(0));
    tr.update(car.x, car.z);
    const out = inp();
    autopilot(car, tr.frame, t, null, out);
    expect(out.steer).toBeGreaterThan(0.05);
    // with traffic: the hazard lane is not taken to pass a slow car in lane 1 (lane 2 is blocked)
    const b = botAt(1, 40);
    const tb = Track.fromSource({ ...straightSource(1000, 3), hazards: [{ sStart: 150, sEnd: 230, side: 'left' }] });
    autopilot(b.car, b.tr.frame, tb, [{ sU: 130, lane: 1, v: 20 }, { sU: 102, lane: 2, v: 30 }], out);
    expect(Math.abs(out.steer)).toBeLessThan(0.05);
  });
});
