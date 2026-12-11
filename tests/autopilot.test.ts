import { describe, expect, it } from 'vitest';
import { AUTOPILOT } from '../src/config/autopilot';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import { autopilot, laneAt } from '../src/gameplay/Autopilot';
import { createCarState, resetCarState, stepCar, type DriveInput } from '../src/physics/CarPhysics';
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
    autopilot(car, tr.frame, t, [{ sU: 130, lane: 1 }], out);
    // centre lane blocked, both sides free → left (lane 0): steer left
    expect(out.steer).toBeLessThan(0);
    autopilot(car, tr.frame, t, [{ sU: 130, lane: 1 }, { sU: 140, lane: 0 }], out);
    expect(out.steer).toBeGreaterThan(0);
  });
});
