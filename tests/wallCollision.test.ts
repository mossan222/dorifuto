import { describe, expect, it } from 'vitest';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import { bayside } from '../src/courses/bayside';
import {
  carSpeed,
  createCarState,
  resetCarState,
  stepCar,
  type CarState,
  type DriveInput,
} from '../src/physics/CarPhysics';
import { DEG, wrapPi } from '../src/physics/math2d';
import { createTrackFrame, Track, type TrackFrame } from '../src/physics/track/Track';
import { TrackTracker } from '../src/physics/track/TrackTracker';
import { collideWalls, createWallHit } from '../src/physics/WallCollision';
import { straightSource } from './fixtures';

const straight = Track.fromSource(straightSource(600));
const bay = Track.fromSource(bayside);
const P = TUNING;

const input = (o: Partial<DriveInput> = {}): DriveInput => ({ throttle: 0, brake: 0, steer: 0, drift: false, ...o });

function halfExtent(heading: number, psi: number): number {
  const rel = wrapPi(heading - psi);
  return (P.CAR_LENGTH / 2) * Math.abs(Math.sin(rel)) + (P.CAR_WIDTH / 2) * Math.abs(Math.cos(rel));
}

/** Car at track coords (s, d), heading ψ(s) + relHeading, moving along its heading. */
function carOnTrack(t: Track, s: number, d: number, relHeading: number, speed: number): { car: CarState; f: TrackFrame } {
  const w = { x: 0, y: 0, z: 0 };
  t.toWorld(s, d, w);
  const f = createTrackFrame();
  t.sampleAt(s, f);
  const car = createCarState();
  resetCarState(car, w.x, w.z, f.psi + relHeading, speed);
  t.project(car.x, car.z, s, f);
  return { car, f };
}

/** Penetrating the right wall by `pen` metres at the given approach angle (right = heading decreases). */
function intoRightWall(t: Track, s: number, angleDeg: number, speed: number, pen = 0.05) {
  const rel = -angleDeg * DEG;
  const psi = t.sampleAt(s, createTrackFrame()).psi;
  const d = t.wallRight(s) - halfExtent(psi + rel, psi) + pen;
  return carOnTrack(t, s, d, rel, speed);
}

describe('WallCollision (SPEC 2.9)', () => {
  it('50 m/s at 10°: speed ≈ 42 ± 1.5 m/s, pushed back inside, nose 43% toward the wall', () => {
    const { car, f } = intoRightWall(straight, 100, 10, 50);
    const hit = collideWalls(car, f, straight, P, createWallHit());
    expect(hit.side).toBe(1);
    expect(hit.impact).toBeCloseTo(50 * Math.sin(10 * DEG), 6);
    expect(hit.sev).toBeCloseTo(hit.impact / P.WALL_FULL_IMPACT, 9);
    expect(Math.abs(carSpeed(car) - 42)).toBeLessThan(1.5);
    expect(hit.scraping).toBe(true);
    expect(car.heading / DEG).toBeCloseTo(-10 * (1 - P.WALL_ALIGN * hit.sev), 6);
    // outside the wall? re-project the new position
    const g = straight.project(car.x, car.z, 100, createTrackFrame());
    expect(Math.abs(g.d) + halfExtent(car.heading, g.psi)).toBeLessThanOrEqual(straight.wallRight(100) + 1e-6);
    expect(g.d).toBeCloseTo(f.d, 6);
    // now moving away from the wall
    expect(car.vx).toBeGreaterThan(0); // right normal is −X on this track
  });

  it('near head-on impacts bounce back but never stop the car', () => {
    for (const a of [60, 80, 89]) {
      const { car, f } = intoRightWall(straight, 100, a, 50);
      const hit = collideWalls(car, f, straight, P, createWallHit());
      expect(hit.sev).toBe(1);
      expect(carSpeed(car)).toBeGreaterThan(0);
      expect(car.drifting).toBe(false);
    }
  });

  it('left wall mirrors the right wall', () => {
    const psi = 0;
    const rel = 10 * DEG;
    const d = straight.wallLeft(100) + halfExtent(rel, psi) - 0.05;
    const { car, f } = carOnTrack(straight, 100, d, rel, 50);
    const hit = collideWalls(car, f, straight, P, createWallHit());
    expect(hit.side).toBe(-1);
    expect(Math.abs(carSpeed(car) - 42)).toBeLessThan(1.5);
    expect(car.heading).toBeLessThan(rel);
  });

  it('no contact well inside the walls', () => {
    const { car, f } = carOnTrack(straight, 100, 3.6, 0, 50);
    const vx = car.vx;
    const hit = collideWalls(car, f, straight, P, createWallHit());
    expect(hit.side).toBe(0);
    expect(hit.impact).toBe(0);
    expect(hit.scraping).toBe(false);
    expect(car.vx).toBe(vx);
  });

  it('a car resting against the wall is pushed out without an impact', () => {
    const { car, f } = intoRightWall(straight, 100, 0, 0, 0.2);
    const hit = collideWalls(car, f, straight, P, createWallHit());
    expect(hit.side).toBe(1);
    expect(hit.impact).toBe(0);
    expect(hit.scraping).toBe(false);
    expect(f.d).toBeCloseTo(straight.wallRight(100) - P.CAR_WIDTH / 2, 9);
  });

  it('300 steps of steering into the wall at full throttle never leave the road', () => {
    for (const t of [straight, bay]) {
      for (const steer of [1, -1]) {
        const s0 = t === bay ? 1100 : 100;
        const { car } = carOnTrack(t, s0, 0, 0, 45);
        const tr = new TrackTracker(t);
        tr.reset(s0);
        tr.update(car.x, car.z);
        const hit = createWallHit();
        let touched = 0;
        for (let i = 0; i < 300; i++) {
          stepCar(car, input({ throttle: 1, steer }), FIXED_DT, P);
          tr.update(car.x, car.z);
          collideWalls(car, tr.frame, t, P, hit);
          if (hit.side !== 0) touched++;
          tr.update(car.x, car.z);
          const wall = tr.d > 0 ? t.wallRight(tr.s) : -t.wallLeft(tr.s);
          expect(Math.abs(tr.d) + halfExtent(car.heading, tr.frame.psi)).toBeLessThanOrEqual(wall + 1e-6);
          expect(carSpeed(car)).toBeGreaterThan(0);
        }
        expect(touched).toBeGreaterThan(0);
      }
    }
  });

  it('v1.5: a hard hit keeps the drift (the charge is drained instead); the old cancel only when enabled', () => {
    const hard = intoRightWall(straight, 100, 15, 45);
    hard.car.drifting = true;
    hard.car.driftDir = 1;
    const h1 = collideWalls(hard.car, hard.f, straight, P, createWallHit());
    expect(h1.sev).toBeGreaterThanOrEqual(P.WALL_DRIFT_CANCEL_SEV);
    expect(hard.car.drifting).toBe(true);
    expect(hard.car.driftEnd).toBe('none');

    const old = intoRightWall(straight, 100, 15, 45);
    old.car.drifting = true;
    old.car.driftDir = 1;
    const h0 = collideWalls(old.car, old.f, straight, { ...P, WALL_DRIFT_CANCEL_ENABLED: true }, createWallHit());
    expect(h0.sev).toBeCloseTo(h1.sev, 9); // same severity either way
    expect(old.car.drifting).toBe(false);
    expect(old.car.driftEnd).toBe('cancel');

    const light = intoRightWall(straight, 100, 3, 45);
    light.car.drifting = true;
    light.car.driftDir = 1;
    const h2 = collideWalls(light.car, light.f, straight, P, createWallHit());
    expect(h2.sev).toBeLessThan(P.WALL_DRIFT_CANCEL_SEV);
    expect(h2.scraping).toBe(true);
    expect(light.car.drifting).toBe(true);
    expect(light.car.driftEnd).toBe('none');
  });

  it('drift angle widens the d extent', () => {
    // sideways-ish car at the same d hits while a straight one does not
    const d = straight.wallRight(100) - P.CAR_WIDTH / 2 - 0.1;
    const a = carOnTrack(straight, 100, d, 0, 30);
    expect(collideWalls(a.car, a.f, straight, P, createWallHit()).side).toBe(0);
    const b = carOnTrack(straight, 100, d, -30 * DEG, 0);
    expect(collideWalls(b.car, b.f, straight, P, createWallHit()).side).toBe(1);
  });

  it('merge lane: the left wall is one lane further out', () => {
    const { car, f } = carOnTrack(bay, 1060, -8.5, 0, 40);
    expect(collideWalls(car, f, bay, P, createWallHit()).side).toBe(0);
    const o = carOnTrack(bay, 1200, -8.5, 0, 40); // after the taper: hits
    expect(collideWalls(o.car, o.f, bay, P, createWallHit()).side).toBe(-1);
  });

  it('sprint ends act as walls across the track', () => {
    // reversing past the start
    const a = carOnTrack(straight, 2, 0, 0, 0);
    a.car.vz = -5;
    a.car.z = -0.5;
    straight.project(a.car.x, a.car.z, 0, a.f);
    const h1 = collideWalls(a.car, a.f, straight, P, createWallHit());
    expect(a.car.z).toBeCloseTo(1, 6);
    expect(a.car.vz).toBeGreaterThan(0);
    expect(h1.impact).toBeCloseTo(5, 6);
    // running past the end
    const b = carOnTrack(straight, straight.length - 2, 0, 0, 30);
    b.car.z = straight.length + 0.5;
    straight.project(b.car.x, b.car.z, straight.length - 2, b.f);
    collideWalls(b.car, b.f, straight, P, createWallHit());
    expect(b.car.z).toBeCloseTo(straight.length - 1, 6);
    expect(b.car.vz).toBeLessThan(0);
  });
});
