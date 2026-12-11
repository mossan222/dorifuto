// Course validity rules (SPEC 2.8), run for every registered course.
import { describe, expect, it } from 'vitest';
import { TRACK } from '../src/config/track';
import { COURSES, getCourse, getCourseById } from '../src/courses';
import { buildPath } from '../src/physics/track/PathBuilder';
import { Track } from '../src/physics/track/Track';

describe('course registry', () => {
  it('getCourse is 1-based and clamps', () => {
    expect(getCourse(1)).toBe(COURSES[0]);
    expect(getCourse(0)).toBe(COURSES[0]);
    expect(getCourse(99)).toBe(COURSES[COURSES.length - 1]);
    expect(getCourse(NaN)).toBe(COURSES[0]);
    expect(getCourseById('bayside')).toBe(COURSES[0]);
  });

  it('ids are unique', () => {
    expect(new Set(COURSES.map((c) => c.id)).size).toBe(COURSES.length);
  });
});

for (const c of COURSES) {
  describe(`course ${c.id} (SPEC 2.8)`, () => {
    const t = Track.fromSource(c);
    const count = t.x.length;
    const goal = c.type === 'lap' ? t.length : (c.goalS ?? t.length);

    it('1. min curvature radius ≥ MIN_RADIUS', () => {
      let maxK = 0;
      for (let k = 0; k < count; k++) maxK = Math.max(maxK, Math.abs(t.kappa[k]));
      expect(1 / maxK).toBeGreaterThanOrEqual(TRACK.MIN_RADIUS);
    });

    it('2. max |grade| ≤ MAX_GRADE', () => {
      let g = 0;
      for (let k = 0; k < count; k++) g = Math.max(g, Math.abs(t.grade[k]));
      expect(g).toBeLessThanOrEqual(TRACK.MAX_GRADE);
    });

    it('3. walls never move inward faster than MAX_EDGE_SLOPE', () => {
      const step = 0.5;
      for (let s = 0; s + step <= t.length; s += step) {
        const inR = (t.wallRight(s) - t.wallRight(s + step)) / step;
        const inL = (t.wallLeft(s + step) - t.wallLeft(s)) / step;
        expect(inR).toBeLessThanOrEqual(TRACK.MAX_EDGE_SLOPE + 1e-9);
        expect(inL).toBeLessThanOrEqual(TRACK.MAX_EDGE_SLOPE + 1e-9);
      }
      for (const x of c.extraLanes ?? []) {
        expect(x.sStart).toBeLessThan(x.sTaper);
        expect(x.sTaper).toBeLessThan(x.sEnd);
      }
    });

    it('4. lap closes / sprint leaves ≥ 200 m run-off after the goal', () => {
      if (c.type === 'lap') {
        const p = buildPath(c.origin, c.path, 'lap');
        expect(p.closureError).toBeLessThan(TRACK.LAP_CLOSURE_TOL);
        expect(Math.abs(Math.abs(p.yawTotal) - 2 * Math.PI)).toBeLessThan(1e-6);
        expect(c.goalS).toBeUndefined();
      } else {
        expect(c.goalS).toBeDefined();
        expect(goal + 200).toBeLessThanOrEqual(t.length);
      }
    });

    it('5. points ≥ 550 m apart along the track are ≥ 100 m apart horizontally', () => {
      const stride = 4;
      const L = t.length;
      let minDist = Infinity;
      for (let i = 0; i < count; i += stride) {
        const si = i * t.ds;
        for (let j = i + stride; j < count; j += stride) {
          const sj = j * t.ds;
          let arc = sj - si;
          if (t.closed) arc = Math.min(arc, L - arc);
          if (arc < 550) continue;
          minDist = Math.min(minDist, Math.hypot(t.x[i] - t.x[j], t.z[i] - t.z[j]));
        }
      }
      expect(minDist).toBeGreaterThanOrEqual(100);
    });

    it('6. checkpoints / start / gates are valid', () => {
      expect(c.startS).toBeGreaterThanOrEqual(0);
      expect(c.startS).toBeLessThan(goal);
      expect(Number.isInteger(c.startLane)).toBe(true);
      expect(c.startLane).toBeGreaterThanOrEqual(0);
      expect(c.startLane).toBeLessThan(c.lanes);
      expect(c.lanes).toBe(t.lanes);
      let prev = c.startS;
      for (const cp of c.checkpoints) {
        expect(cp).toBeGreaterThan(prev);
        prev = cp;
      }
      expect(prev).toBeLessThan(goal);
      for (const g of c.gates) {
        const span = g.lanes ?? 1;
        expect(Number.isInteger(g.lane)).toBe(true);
        expect(g.lane).toBeGreaterThanOrEqual(0);
        expect(g.lane + span - 1).toBeLessThan(c.lanes);
        expect(g.s).toBeGreaterThanOrEqual(0);
        expect(g.s).toBeLessThanOrEqual(t.length);
      }
      // SPEC 5.1 rule 4: consecutive gates ≥ 150 m apart (lap: across the line too)
      const gs = c.gates.map((g) => g.s).sort((a, b) => a - b);
      for (let i = 1; i < gs.length; i++) expect(gs[i] - gs[i - 1]).toBeGreaterThanOrEqual(150);
      if (c.type === 'lap' && gs.length > 1) expect(gs[0] + t.length - gs[gs.length - 1]).toBeGreaterThanOrEqual(150);
      for (const st of c.traffic.streams) {
        expect(st.lane).toBeGreaterThanOrEqual(0);
        expect(st.lane).toBeLessThan(c.lanes);
      }
      expect(c.medals.gold).toBeLessThan(c.medals.silver);
      expect(c.medals.silver).toBeLessThan(c.medals.bronze);
      expect(c.medals.bronze).toBeLessThanOrEqual(c.timeLimit);
    });
  });
}
