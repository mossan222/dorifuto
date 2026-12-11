import { describe, expect, it } from 'vitest';
import { bayside } from '../src/courses/bayside';
import { createTrackFrame, Track } from '../src/physics/track/Track';
import { TrackTracker } from '../src/physics/track/TrackTracker';
import { MIDTOWN_SOURCE } from './fixtures';

const bay = Track.fromSource(bayside);
const mid = Track.fromSource(MIDTOWN_SOURCE);

describe('Track.project', () => {
  it('project(toWorld(s, d)) recovers (s, d) within 1e-3 m for d ∈ [−12, 12]', () => {
    const w = { x: 0, y: 0, z: 0 };
    const f = createTrackFrame();
    for (const t of [bay, mid]) {
      let maxErr = 0;
      const sEnd = t.closed ? t.length : t.length - 1;
      for (let s = 0.5; s < sEnd; s += 3.7) {
        for (let d = -12; d <= 12; d += 3) {
          t.toWorld(s, d, w);
          // hint a few metres off, as from the previous frame
          t.project(w.x, w.z, s - 0.6, f);
          const ds = Math.abs(t.deltaS(f.s, s));
          maxErr = Math.max(maxErr, ds, Math.abs(f.d - d));
        }
      }
      expect(maxErr).toBeLessThan(1e-3);
    }
  });

  it('fills the frame with the centre-line point at s', () => {
    const f = createTrackFrame();
    const w = { x: 0, y: 0, z: 0 };
    bay.toWorld(1189, 4, w);
    bay.project(w.x, w.z, 1185, f);
    expect(f.s).toBeCloseTo(1189, 3);
    expect(f.d).toBeCloseTo(4, 3);
    expect(f.kappa).toBeLessThan(0);
    expect(Math.hypot(f.x - w.x, f.z - w.z)).toBeCloseTo(4, 3);
  });

  it('open track: points beyond the ends clamp to s = 0 / L', () => {
    const f = createTrackFrame();
    bay.project(1, -5, 0, f); // behind the start (start faces +Z)
    expect(f.s).toBe(0);
    expect(f.d).toBeCloseTo(-1, 6);
  });
});

describe('TrackTracker', () => {
  it('reset sets s = sU = s0', () => {
    const tr = new TrackTracker(bay);
    tr.reset(30);
    expect(tr.s).toBe(30);
    expect(tr.sU).toBe(30);
    expect(tr.frame.s).toBe(30);
  });

  it('follows a car driving along the lane', () => {
    const tr = new TrackTracker(bay);
    tr.reset(30);
    const w = { x: 0, y: 0, z: 0 };
    for (let s = 30; s <= 1900; s += 0.6) {
      bay.toWorld(s, 3.6, w);
      tr.update(w.x, w.z);
    }
    expect(tr.s).toBeCloseTo(1899.6, 1);
    expect(tr.sU).toBeCloseTo(tr.s, 6);
    expect(tr.d).toBeCloseTo(3.6, 3);
  });

  it('closed course: sU increases monotonically across L', () => {
    const tr = new TrackTracker(mid);
    const L = mid.length;
    tr.reset(L - 50);
    const w = { x: 0, y: 0, z: 0 };
    let prev = tr.sU;
    for (let i = 1; i <= 250; i++) {
      mid.toWorld(L - 50 + i * 0.6, -2, w);
      tr.update(w.x, w.z);
      expect(tr.sU).toBeGreaterThan(prev);
      prev = tr.sU;
    }
    expect(tr.s).toBeLessThan(L / 2); // wrapped
    expect(tr.sU).toBeCloseTo(L - 50 + 250 * 0.6, 3);
  });

  it('closed course: driving backwards across 0 makes sU decrease past 0', () => {
    const tr = new TrackTracker(mid);
    tr.reset(5);
    const w = { x: 0, y: 0, z: 0 };
    for (let i = 1; i <= 20; i++) {
      mid.toWorld(5 - i * 0.5, 0, w);
      tr.update(w.x, w.z);
    }
    expect(tr.sU).toBeCloseTo(-5, 3);
    expect(tr.s).toBeCloseTo(mid.length - 5, 3);
  });
});
