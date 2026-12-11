import { describe, expect, it } from 'vitest';
import { Shake, noise1 } from '../src/camera/Shake';
import { SHAKE } from '../src/config/fx';
import { DEG } from '../src/physics/math2d';

describe('noise1', () => {
  it('is smooth, bounded and deterministic', () => {
    let prev = noise1(0, 1);
    for (let t = 0.01; t < 50; t += 0.01) {
      const v = noise1(t, 1);
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
      expect(Math.abs(v - prev)).toBeLessThan(0.1);
      prev = v;
    }
    expect(noise1(3.7, 2)).toBe(noise1(3.7, 2));
    expect(noise1(3.7, 2)).not.toBe(noise1(3.7, 3));
  });
});

describe('Shake (SPEC 6.3)', () => {
  it('trauma adds up to 1 and decays at SHAKE_DECAY per second', () => {
    const s = new Shake();
    s.add(0.7);
    s.add(0.7);
    expect(s.trauma).toBe(1);
    s.update(0.25);
    expect(s.trauma).toBeCloseTo(1 - SHAKE.DECAY * 0.25, 9);
    for (let i = 0; i < 120; i++) s.update(1 / 60);
    expect(s.trauma).toBe(0);
  });

  it('offset ≤ MAX_OFFSET·trauma², rotation ≤ MAX_ROT·trauma²', () => {
    const s = new Shake();
    for (let i = 0; i < 200; i++) {
      s.trauma = 0.6;
      s.update(1 / 120);
      const k = 0.6 * 0.6;
      for (const v of [s.offset.x, s.offset.y, s.offset.z]) expect(Math.abs(v)).toBeLessThanOrEqual(SHAKE.MAX_OFFSET * k + 1e-12);
      for (const v of [s.rot.x, s.rot.y, s.rot.z]) expect(Math.abs(v)).toBeLessThanOrEqual(SHAKE.MAX_ROT * DEG * k + 1e-12);
    }
  });

  it('floor only raises the trauma; the high-speed rumble starts at 50 m/s', () => {
    const s = new Shake();
    s.floor(SHAKE.SCRAPE_FLOOR);
    expect(s.trauma).toBe(SHAKE.SCRAPE_FLOOR);
    s.floor(0.05);
    expect(s.trauma).toBe(SHAKE.SCRAPE_FLOOR);
    expect(s.speedFloor(45)).toBe(0);
    expect(s.speedFloor(SHAKE.SPEED_FROM + SHAKE.SPEED_RANGE)).toBeCloseTo(SHAKE.SPEED_FLOOR, 12);
    expect(s.speedFloor(80)).toBeCloseTo(SHAKE.SPEED_FLOOR, 12);
  });

  it('intensity 0 (setting off) gives no motion; reset clears everything', () => {
    const s = new Shake();
    s.intensity = 0;
    s.add(1);
    s.update(0.05);
    expect(s.offset.x).toBe(0);
    expect(s.rot.z).toBe(0);
    s.intensity = 1;
    s.add(1);
    s.update(0.05);
    s.reset();
    expect(s.trauma).toBe(0);
    expect(s.offset.y).toBe(0);
    expect(s.rot.x).toBe(0);
  });
});
