import { describe, expect, it } from 'vitest';
import { TRACK } from '../src/config/track';
import { bayside } from '../src/courses/bayside';
import { DEG } from '../src/physics/math2d';
import { buildPath } from '../src/physics/track/PathBuilder';
import { createTrackPoint, Track } from '../src/physics/track/Track';
import { MIDTOWN_SOURCE, straightSource } from './fixtures';

const bay = Track.fromSource(bayside);
const mid = Track.fromSource(MIDTOWN_SOURCE);

describe('Track – arc-length table', () => {
  it('total length matches the turtle length within 0.1%', () => {
    const turtle = buildPath(bayside.origin, bayside.path, 'sprint').length;
    expect(Math.abs(bay.length - turtle) / turtle).toBeLessThan(0.001);
    expect(bay.closed).toBe(false);
    expect(bay.x.length).toBe(bay.n + 1);
    expect(mid.closed).toBe(true);
    expect(mid.x.length).toBe(mid.n);
  });

  it('adjacent samples are ds apart (±0.5%), ds ≈ SAMPLE_DS', () => {
    for (const t of [bay, mid]) {
      expect(Math.abs(t.ds - TRACK.SAMPLE_DS)).toBeLessThan(0.01);
      const count = t.x.length;
      const pairs = t.closed ? count : count - 1;
      for (let k = 0; k < pairs; k++) {
        const j = (k + 1) % count;
        const d = Math.hypot(t.x[j] - t.x[k], t.z[j] - t.z[k]);
        expect(Math.abs(d - t.ds) / t.ds).toBeLessThan(0.005);
      }
    }
  });

  it('starts at the origin, heading along it', () => {
    const p = bay.sampleAt(0, createTrackPoint());
    expect(p.x).toBeCloseTo(0, 9);
    expect(p.z).toBeCloseTo(0, 9);
    expect(p.y).toBeCloseTo(14, 9);
    expect(p.psi).toBeCloseTo(0, 6);
  });

  it('right curves have kappa < 0, left curves kappa > 0', () => {
    const p = createTrackPoint();
    expect(bay.sampleAt(270, p).kappa).toBeLessThan(0); // R170 right
    expect(bay.sampleAt(570, p).kappa).toBeGreaterThan(0); // R100 left
    expect(Math.abs(bay.sampleAt(100, p).kappa)).toBeLessThan(1e-6); // straight
  });

  it('R90 section: 1/|kappa| ≈ 90 ±3%, bank ≈ 7/90 rad (right side down)', () => {
    const p = createTrackPoint();
    for (let s = 1175 + 30; s <= 1387 - 30; s += 1) {
      bay.sampleAt(s, p);
      expect(Math.abs(1 / Math.abs(p.kappa) - 90) / 90).toBeLessThan(0.03);
    }
    bay.sampleAt(1281, p);
    expect(p.bank).toBeGreaterThan(0);
    expect(p.bank).toBeCloseTo(TRACK.BANK_GAIN / 90, 2);
    expect(p.bank).toBeLessThanOrEqual(TRACK.BANK_MAX * DEG);
  });

  it('heading psi rotates by the path angle across an arc', () => {
    const p = createTrackPoint();
    const a = bay.sampleAt(1175 - 25, p).psi;
    const b = bay.sampleAt(1387 + 25, p).psi;
    // bayside heading before the 135° right: 50 − 95 + 60 − 60 = −45° left of start → psi = +45°
    expect(a / DEG).toBeCloseTo(45, 1);
    expect(b / DEG).toBeCloseTo(45 - 135, 1);
  });

  it('elevation follows the rises and grade stays small', () => {
    const p = createTrackPoint();
    expect(bay.sampleAt(900, p).y).toBeCloseTo(14, 6);
    expect(bay.sampleAt(1260, p).y).toBeCloseTo(18, 3);
    expect(bay.sampleAt(bay.length, p).y).toBeCloseTo(12, 6);
    expect(bay.sampleAt(1095, p).grade).toBeGreaterThan(0.03); // mid-rise ≈ 1.5·4/160
  });

  it('wrapS / deltaS: open clamps, closed wraps', () => {
    expect(bay.wrapS(-5)).toBe(0);
    expect(bay.wrapS(bay.length + 5)).toBe(bay.length);
    expect(bay.deltaS(10, bay.length - 10)).toBeCloseTo(20 - bay.length, 9);
    const L = mid.length;
    expect(mid.wrapS(-5)).toBeCloseTo(L - 5, 9);
    expect(mid.wrapS(L + 5)).toBeCloseTo(5, 9);
    expect(mid.deltaS(5, L - 5)).toBeCloseTo(10, 9);
    expect(mid.deltaS(L - 5, 5)).toBeCloseTo(-10, 9);
  });

  it('closed track is continuous across s = L', () => {
    const a = mid.sampleAt(mid.length - 0.001, createTrackPoint());
    const b = mid.sampleAt(0.001, createTrackPoint());
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.01);
  });

  it('toWorld: d offsets along the right normal, banked y', () => {
    const t = Track.fromSource(straightSource());
    const o = { x: 0, y: 0, z: 0 };
    t.toWorld(100, 2, o); // heading +Z → right = −X
    expect(o.x).toBeCloseTo(-2, 9);
    expect(o.z).toBeCloseTo(100, 9);
    expect(o.y).toBeCloseTo(10, 9);
    const p = createTrackPoint();
    bay.sampleAt(1189, p);
    bay.toWorld(1189, 5, o);
    expect(o.y).toBeCloseTo(p.y - 5 * Math.sin(p.bank), 9);
    expect(o.y).toBeLessThan(p.y); // right curve: inside (right) is lower
  });
});

describe('Track – lanes and walls', () => {
  it('laneCenter follows (i − (N−1)/2)·LANE_WIDTH, also for merge lanes', () => {
    expect(bay.laneCenter(-1)).toBeCloseTo(-7.2, 12);
    expect(bay.laneCenter(0)).toBeCloseTo(-3.6, 12);
    expect(bay.laneCenter(1)).toBeCloseTo(0, 12);
    expect(bay.laneCenter(2)).toBeCloseTo(3.6, 12);
    const four = Track.fromSource(straightSource(600, 4));
    expect(four.laneCenter(0)).toBeCloseTo(-5.4, 12);
    expect(four.laneCenter(3)).toBeCloseTo(5.4, 12);
    expect(four.halfWidth).toBeCloseTo(8.6, 12);
  });

  it('base half width H = 6.8 m for 3 lanes', () => {
    expect(bay.wallRight(100)).toBeCloseTo(6.8, 12);
    expect(bay.wallLeft(100)).toBeCloseTo(-6.8, 12);
  });

  it('extra lane width is piecewise linear (step in, taper out)', () => {
    // { side:'left', sStart:1030, sTaper:1100, sEnd:1170 }
    expect(bay.wallLeft(1029.9)).toBeCloseTo(-6.8, 12);
    expect(bay.wallLeft(1030)).toBeCloseTo(-10.4, 12);
    expect(bay.wallLeft(1060)).toBeCloseTo(-10.4, 12);
    expect(bay.wallLeft(1100)).toBeCloseTo(-10.4, 12);
    expect(bay.wallLeft(1135)).toBeCloseTo(-8.6, 12);
    expect(bay.wallLeft(1170)).toBeCloseTo(-6.8, 12);
    expect(bay.wallRight(1060)).toBeCloseTo(6.8, 12);
    expect(bay.extraLaneFactor('left', 1117.5)).toBeCloseTo(0.75, 12);
  });
});
