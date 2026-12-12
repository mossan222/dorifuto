// Course-out fall visual (SPEC 11.3, TASKS 5-9): outward flow decaying with τ, gravity, roll / nose-down,
// hidden below the ground or after FALL_HIDE_TIME.
import { describe, expect, it } from 'vitest';
import { WRECK_FX } from '../src/config/fx';
import { CourseOutFall } from '../src/render/fx/WreckFx';

describe('CourseOutFall', () => {
  it('flows outward, falls, rolls to the side and hides at the ground', () => {
    const f = new CourseOutFall();
    f.begin(0, 40, 0, 1);
    const dt = 1 / 60;
    let hiddenAt = -1;
    for (let i = 0; i < 200 && hiddenAt < 0; i++) {
      f.update(dt, 20);
      if (f.justHidden) hiddenAt = f.t;
    }
    // y = 20 − 9·t² < 0 at t ≈ 1.49 s (before FALL_HIDE_TIME)
    expect(hiddenAt).toBeGreaterThan(1.45);
    expect(hiddenAt).toBeLessThan(1.53);
    expect(f.hidden).toBe(true);
    expect(f.dz).toBeCloseTo(40 * WRECK_FX.FALL_FLOW_TAU * (1 - Math.exp(-f.t / WRECK_FX.FALL_FLOW_TAU)), 0);
    expect(f.roll).toBeGreaterThan(0);
    expect(f.pitch).toBeGreaterThan(0);
    const dy = f.dy;
    f.update(dt, 20);
    expect(f.dy).toBe(dy); // frozen once hidden
    expect(f.justHidden).toBe(false);
  });

  it('a high deck hides after FALL_HIDE_TIME; left side rolls the other way; reset clears', () => {
    const f = new CourseOutFall();
    f.begin(10, 0, 0, -1);
    for (let i = 0; i < 200 && !f.hidden; i++) f.update(1 / 60, 500);
    expect(f.t).toBeCloseTo(WRECK_FX.FALL_HIDE_TIME, 1);
    expect(f.roll).toBeLessThan(0);
    f.reset();
    expect(f.active).toBe(false);
    expect(f.hidden).toBe(false);
    expect(f.dx).toBe(0);
  });
  it('v1.3 gap fall: no roll, nose down at FALL_PITCH_RATE', () => {
    const f = new CourseOutFall();
    f.begin(0, 40, 0, 1, 0);
    f.update(0.5, 50);
    expect(f.roll).toBe(0);
    expect(f.pitch).toBeCloseTo(0.5 * WRECK_FX.FALL_PITCH_RATE * (Math.PI / 180), 6);
  });
});
