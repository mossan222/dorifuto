// Wall near-pin (SPEC 11.5 / 11.7, TASKS 5-10): near / razor awards, contact fails, straights do not
// count, cooldown and re-arm, the combo shared with the near misses, hazard sides excluded.
import { describe, expect, it } from 'vitest';
import { BOOST_SOURCES, WALL_PIN } from '../src/config/boost';
import { TUNING } from '../src/config/tuning';
import { Boost } from '../src/gameplay/Boost';
import { MiniTurbo } from '../src/gameplay/MiniTurbo';
import { NearMiss } from '../src/gameplay/NearMiss';
import { WallPin, type WallPinInput } from '../src/gameplay/WallPin';
import { carSpeed, createCarState, resetCarState } from '../src/physics/CarPhysics';
import { createTrackFrame, Track } from '../src/physics/track/Track';

const DT = 1 / 120;
const V = 50;
const SRC = {
  origin: { x: 0, y: 10, z: 0, heading: 0 },
  path: [
    { kind: 'straight' as const, length: 300 },
    { kind: 'arc' as const, radius: 100, angle: 120 }, // right-hand curve
    { kind: 'straight' as const, length: 300 },
  ],
  type: 'sprint' as const,
  lanes: 3,
};
const track = Track.fromSource(SRC);
const hzTrack = Track.fromSource({ ...SRC, hazards: [{ sStart: 300, sEnd: 500, side: 'left' as const }] });
const HALF = TUNING.CAR_WIDTH / 2;

function rig(t: Track = track) {
  const car = createCarState();
  resetCarState(car, 0, 0, 0, V);
  return { pin: new WallPin(t), boost: new Boost(), mt: new MiniTurbo(), nm: new NearMiss(), car };
}

/** Input at s with the car `gap` metres from the wall on `side` (straight-ahead heading). */
function input(t: Track, s: number, side: -1 | 1, gap: number, extra: Partial<WallPinInput> = {}): WallPinInput {
  const f = t.sampleAt(s, createTrackFrame());
  const d = side > 0 ? t.wallRight(s) - HALF - gap : t.wallLeft(s) + HALF + gap;
  return { s, d, psiRel: 0, kappa: f.kappa, speed: V, vTrack: V, airborne: false, drifting: false, touchedSide: 0, ...extra };
}

/** Run `len` metres at `gap` from s0, then pull away (gap 2 m). Returns the phases seen and the end s. */
function run(r: ReturnType<typeof rig>, t: Track, s0: number, side: -1 | 1, gap: number, len: number, tw = 0, extra: Partial<WallPinInput> = {}) {
  const phases: string[] = [];
  let s = s0;
  const steps = Math.ceil(len / (V * DT));
  for (let i = 0; i <= steps; i++, s += V * DT) {
    const ph = r.pin.update(input(t, s, side, gap, extra), DT, tw + i * DT, r.boost, r.mt, r.nm, r.car);
    if (ph !== 'none') phases.push(ph);
  }
  const ph = r.pin.update(input(t, s, side, 2, extra), DT, tw + (steps + 1) * DT, r.boost, r.mt, r.nm, r.car);
  if (ph !== 'none') phases.push(ph);
  return { phases, s };
}

describe('WallPin (SPEC 11.5)', () => {
  it('right-hand curve: 0.5 m from the inner (right) wall for 20 m → NEAR PIN, IN', () => {
    expect(track.sampleAt(400, createTrackFrame()).kappa).toBeLessThan(0);
    const r = rig();
    const { phases } = run(r, track, 330, 1, 0.5, 20);
    expect(phases).toEqual(['start', 'award']);
    expect(r.pin.tier).toBe('near');
    expect(r.pin.inOut).toBe('in');
    expect(r.pin.side).toBe(1);
    expect(r.pin.len).toBeGreaterThanOrEqual(20);
    expect(r.pin.minGap).toBeCloseTo(0.5, 6);
    const lenMult = 1 + WALL_PIN.PIN_LEN_BONUS * ((r.pin.len - WALL_PIN.PIN_MIN_LEN) / WALL_PIN.PIN_LEN_FULL);
    expect(r.pin.lenMult).toBeCloseTo(lenMult, 9);
    expect(r.boost.source).toBe('pin');
    expect(carSpeed(r.car)).toBeCloseTo(V + BOOST_SOURCES.pin.dv * r.pin.mult, 6);
  });

  it('0.15 m from the outer (left) wall → RAZOR PIN, OUT; drifting adds MT charge', () => {
    const r = rig();
    const { phases } = run(r, track, 330, -1, 0.15, 60, 0, { drifting: true });
    expect(phases).toEqual(['start', 'award']);
    expect(r.pin.tier).toBe('razor');
    expect(r.pin.inOut).toBe('out');
    expect(r.boost.source).toBe('razor');
    expect(r.mt.charge).toBeCloseTo(WALL_PIN.PIN_DRIFT_CHARGE * r.pin.lenMult, 9);
    expect(r.pin.lenMult).toBeGreaterThan(1.3);
  });

  it('touching the wall fails the pin: no reward', () => {
    const r = rig();
    let s = 330;
    const phases: string[] = [];
    for (let i = 0; i < 60; i++, s += V * DT) {
      const ph = r.pin.update(input(track, s, 1, 0.3, { touchedSide: i === 40 ? 1 : 0 }), DT, i * DT, r.boost, r.mt, r.nm, r.car);
      if (ph !== 'none') phases.push(ph);
    }
    expect(phases).toEqual(['start', 'fail']);
    expect(r.boost.source).toBe(null);
    expect(carSpeed(r.car)).toBe(V);
  });

  it('too short, on a straight, too slow or airborne: nothing', () => {
    const a = rig();
    expect(run(a, track, 330, 1, 0.4, 10).phases).toEqual(['start']); // < PIN_MIN_LEN: ends without award
    const b = rig();
    expect(run(b, track, 100, 1, 0.3, 40).phases).toEqual([]);
    const c = rig();
    expect(run(c, track, 330, 1, 0.3, 40, 0, { speed: 25 }).phases).toEqual([]);
    const d = rig();
    expect(run(d, track, 330, 1, 0.3, 40, 0, { airborne: true }).phases).toEqual([]);
  });

  it('cooldown until the clearance exceeds PIN_REARM_GAP, then it re-arms', () => {
    const r = rig();
    const first = run(r, track, 330, 1, 0.5, 20);
    expect(first.phases).toEqual(['start', 'award']);
    // back to the wall at 1.2 m clearance first (< REARM): still cooling down
    let s = first.s;
    r.pin.update(input(track, s, 1, 1.2), DT, 1, r.boost, r.mt, r.nm, r.car);
    expect(r.pin.update(input(track, (s += 1), 1, 0.4), DT, 1.01, r.boost, r.mt, r.nm, r.car)).toBe('none');
    // clear of the wall (> REARM) → idle → a new pin starts
    r.pin.update(input(track, (s += 1), 1, 2.0), DT, 1.02, r.boost, r.mt, r.nm, r.car);
    expect(r.pin.update(input(track, (s += 1), 1, 0.4), DT, 1.03, r.boost, r.mt, r.nm, r.car)).toBe('start');
  });

  it('shares the combo with the near misses', () => {
    const r = rig();
    r.nm.comboHit(0); // a near miss just before
    run(r, track, 330, 1, 0.5, 20, 0.5);
    expect(r.pin.combo).toBe(2);
    expect(r.nm.combo).toBe(2);
    expect(r.pin.mult).toBeCloseTo(Math.min(2, 1.25 * r.pin.lenMult), 9);
    r.nm.comboHit(10); // too late: a new combo
    expect(r.nm.combo).toBe(1);
  });

  it('the side of a hazard section has no wall: no pin there', () => {
    const r = rig(hzTrack);
    expect(run(r, hzTrack, 330, -1, 0.3, 40).phases).toEqual([]);
    const k = rig(hzTrack);
    expect(run(k, hzTrack, 330, 1, 0.3, 20).phases).toEqual(['start', 'award']);
  });
});
