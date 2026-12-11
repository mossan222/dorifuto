import { describe, expect, it } from 'vitest';
import { BOOST, BOOST_SOURCES } from '../src/config/boost';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import { Boost } from '../src/gameplay/Boost';
import { carSpeed, createCarState, resetCarState, stepCar, type PhysicsMods } from '../src/physics/CarPhysics';

function car(speed: number) {
  const s = createCarState();
  resetCarState(s, 0, 0, 0, speed);
  return s;
}

describe('Boost (SPEC 3.7)', () => {
  it('apply: instant dv along the heading, duration and cap bonus', () => {
    const b = new Boost();
    const c = car(40);
    b.apply('mt2', c);
    expect(carSpeed(c)).toBeCloseTo(40 + BOOST_SOURCES.mt2.dv, 9);
    expect(b.remaining).toBe(BOOST_SOURCES.mt2.duration);
    expect(b.capBonus).toBe(BOOST_SOURCES.mt2.capBonus);
    expect(b.accel).toBe(BOOST_SOURCES.mt2.accel);
    expect(b.fired).toBe('mt2');
    expect(b.env).toBe(1);
  });

  it('dv is clamped at MAX_SPEED_ABS', () => {
    const b = new Boost();
    const c = car(TUNING.MAX_SPEED_ABS - 1);
    b.apply('gate', c);
    expect(carSpeed(c)).toBeCloseTo(TUNING.MAX_SPEED_ABS, 9);
  });

  it('repeated apply: remaining ≤ BOOST_MAX_TIME and the largest cap bonus wins', () => {
    const b = new Boost();
    const c = car(30);
    for (let i = 0; i < 10; i++) {
      b.apply('mt3', c);
      b.apply('mt1', c);
      b.apply('gate', c);
      b.apply('mt2', c);
      expect(b.remaining).toBeLessThanOrEqual(BOOST.BOOST_MAX_TIME);
    }
    expect(b.capBonus).toBe(BOOST_SOURCES.gate.capBonus);
    expect(b.accel).toBe(BOOST_SOURCES.gate.accel);
    // remaining is a max, not a sum
    const d = new Boost();
    d.apply('mt3', c);
    d.apply('mt1', c);
    expect(d.remaining).toBe(BOOST_SOURCES.mt3.duration);
  });

  it('a weaker source does not lower an active cap bonus; after expiry it does', () => {
    const b = new Boost();
    const c = car(30);
    b.apply('mt3', c);
    b.apply('mt1', c);
    expect(b.capBonus).toBe(BOOST_SOURCES.mt3.capBonus);
    for (let t = 0; t < 2; t += FIXED_DT) b.update(FIXED_DT);
    expect(b.active).toBe(false);
    b.apply('mt1', c);
    expect(b.capBonus).toBe(BOOST_SOURCES.mt1.capBonus);
  });

  it('envelope fades linearly over the last BOOST_FADE seconds; mods scale with it', () => {
    const b = new Boost();
    const c = car(30);
    b.apply('mt3', c);
    const mods: PhysicsMods = { capBonus: 0, boostAccel: 0 };
    b.remaining = BOOST.BOOST_FADE / 2;
    expect(b.env).toBeCloseTo(0.5, 12);
    b.mods(mods);
    expect(mods.capBonus).toBeCloseTo(BOOST_SOURCES.mt3.capBonus / 2, 12);
    expect(mods.boostAccel).toBeCloseTo(BOOST_SOURCES.mt3.accel / 2, 12);
    b.update(1);
    expect(b.remaining).toBe(0);
    expect(b.env).toBe(0);
    b.mods(mods);
    expect(mods.capBonus).toBe(0);
    expect(mods.boostAccel).toBe(0);
  });

  it('nearMiss extends an active boost (capped) or starts a small one', () => {
    const b = new Boost();
    const c = car(40);
    b.nearMiss('close', 1, c);
    expect(b.remaining).toBe(BOOST_SOURCES.nearClose.duration);
    expect(carSpeed(c)).toBeCloseTo(40 + BOOST_SOURCES.nearClose.dv, 9);
    b.nearMiss('near', 1, c);
    expect(b.remaining).toBeCloseTo(BOOST_SOURCES.nearClose.duration + BOOST.EXTEND_NEAR, 12);
    for (let i = 0; i < 20; i++) b.nearMiss('close', 2, c);
    expect(b.remaining).toBe(BOOST.BOOST_MAX_TIME);
  });

  it('mods raise the speed cap: mt3 reaches ~61 m/s, then eases back at OVERSPEED_DECEL', () => {
    const b = new Boost();
    const c = car(50);
    const mods: PhysicsMods = { capBonus: 0, boostAccel: 0 };
    const inp = { throttle: 1, brake: 0, steer: 0, drift: false };
    let vMax = 0;
    // keep the boost alive (as if chaining) to find the boosted steady speed
    for (let i = 0; i < 6 / FIXED_DT; i++) {
      if (b.remaining < 1) b.apply('mt3', c, 0); // mult 0: no kick, only keeps the state
      if (!b.active) b.apply('mt3', c);
      b.remaining = Math.max(b.remaining, 1);
      stepCar(c, inp, FIXED_DT, TUNING, b.mods(mods));
      b.update(FIXED_DT);
      vMax = Math.max(vMax, carSpeed(c));
    }
    expect(Math.abs(carSpeed(c) - 61)).toBeLessThan(1.5);
    b.reset();
    const v0 = carSpeed(c);
    for (let i = 0; i < 0.5 / FIXED_DT; i++) stepCar(c, inp, FIXED_DT, TUNING, b.mods(mods));
    expect(v0 - carSpeed(c)).toBeGreaterThan(0.5 * TUNING.OVERSPEED_DECEL * 0.9);
  });

  it('reset clears everything', () => {
    const b = new Boost();
    b.apply('gate', car(30));
    b.reset();
    expect(b.remaining).toBe(0);
    expect(b.capBonus).toBe(0);
    expect(b.source).toBe(null);
    expect(b.fired).toBe(null);
  });
});
