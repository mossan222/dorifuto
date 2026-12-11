// Speed lines intensity, tyre smoke and skid marks (SPEC 6.4 / 6.7). Three.js objects only.
import { describe, expect, it } from 'vitest';
import { SKID, SMOKE, SPEED_LINES } from '../src/config/fx';
import { SkidMarks } from '../src/render/fx/SkidMarks';
import { Smoke } from '../src/render/fx/Smoke';
import { SpeedLines, speedLineIntensity } from '../src/render/fx/SpeedLines';

describe('speed lines (SPEC 6.4)', () => {
  it('hidden below 47 m/s, full at 62, boost raises it, capped at 1', () => {
    expect(speedLineIntensity(46.9, 0, 0)).toBe(0);
    expect(speedLineIntensity(SPEED_LINES.TO, 0, 0)).toBe(1);
    expect(speedLineIntensity(30, 1, 0)).toBeCloseTo(SPEED_LINES.BOOST_I, 9);
    expect(speedLineIntensity(60, 1, 0.4)).toBe(1);
    const sl = new SpeedLines();
    sl.update(40, 0, 1 / 60, 16 / 9);
    expect(sl.visible).toBe(false);
    sl.kick();
    sl.update(40, 0, 1 / 60, 16 / 9);
    expect(sl.visible).toBe(true);
    for (let i = 0; i < 120; i++) sl.update(40, 0, 1 / 60, 16 / 9);
    expect(sl.visible).toBe(false);
    sl.update(55, 0, 1 / 60, 16 / 9);
    expect(sl.visible).toBe(true);
    sl.reset();
    expect(sl.visible).toBe(false);
  });
});

const wheels = (x: number) => new Float32Array([x, 0, -1, x, 0, 1]);

describe('tyre smoke (SPEC 6.7)', () => {
  it('only while drifting, puffs die after LIFE, clear empties', () => {
    const s = new Smoke();
    s.update(false, wheels(0), 30, 0, 0.1, 720);
    expect(s.count).toBe(0);
    s.update(true, wheels(0), 30, 0, 0.2, 720);
    expect(s.count).toBe(Math.floor(SMOKE.RATE * 2 * 0.2));
    s.update(false, wheels(0), 30, 0, SMOKE.LIFE, 720);
    expect(s.count).toBe(0);
    s.update(true, wheels(0), 30, 0, 0.2, 720);
    s.clear();
    expect(s.count).toBe(0);
    expect(s.points.visible).toBe(false);
  });
});

describe('skid marks (SPEC 6.7)', () => {
  it('two strips while drifting, broken when the drift ends, ring buffer capped', () => {
    const k = new SkidMarks();
    k.update(true, wheels(0), 1, 0);
    expect(k.count).toBe(0); // first point only
    k.update(true, wheels(1), 1, 0);
    expect(k.count).toBe(2);
    k.update(false, wheels(2), 1, 0);
    k.update(true, wheels(3), 1, 0); // new strip starts: no segment bridging the gap
    expect(k.count).toBe(2);
    for (let i = 4; i < 4 + SKID.SEGMENTS; i++) k.update(true, wheels(i), 1, 0);
    expect(k.count).toBe(SKID.SEGMENTS);
    expect(k.mesh.geometry.drawRange.count).toBe(SKID.SEGMENTS * 6);
    k.clear();
    expect(k.count).toBe(0);
    expect(k.mesh.visible).toBe(false);
  });

  it('points closer than MIN_STEP are skipped', () => {
    const k = new SkidMarks();
    k.update(true, wheels(0), 1, 0);
    k.update(true, wheels(SKID.MIN_STEP * 0.5), 1, 0);
    expect(k.count).toBe(0);
  });
});
