// v1.7 rear approach radar (docs/SPEC_WEATHER_AND_REAR_VIEW.md 2.2 / 6.1): along-road Δs / Δd decisions, the
// hairpin case (close in the world, far along the road), ghost / traffic filters, hysteresis, nearest 4.
import { describe, expect, it } from 'vitest';
import { REAR } from '../src/config/rearView';
import { COURSES, getCourseById } from '../src/courses';
import { courseTrack } from '../src/gameplay/RaceSim';
import { alongDelta, parseRearView, RearRadar, type RadarCourse, type RadarSubject } from '../src/gameplay/RearRadar';
import { createTrackPoint } from '../src/physics/track/Track';
import { blipPosition } from '../src/ui/RearRadarHud';

const OPEN: RadarCourse = { length: 3000, closed: false };
const DT = 1 / 60;

function sub(kind: RadarSubject['kind'], id: number, sU: number, d: number): RadarSubject {
  return { kind, id, sU, d };
}

/** Run n frames with subjects moving at the given along speeds (m/s) relative to a car at speed 30. */
function run(radar: RearRadar, list: { s: RadarSubject; v: number }[], frames: number, course = OPEN, selfS = 1000) {
  let self = selfS;
  for (let f = 0; f < frames; f++) {
    self += 30 * DT;
    for (const x of list) x.s.sU += x.v * DT;
    radar.update({ sU: self, d: 0 }, course, list.map((x) => x.s), list.length, DT, true);
  }
  return radar.blips;
}

describe('RearRadar: side and level', () => {
  it('right behind, closing fast → side 0, caution then danger as it gets close', () => {
    const r = new RearRadar();
    const car = { s: sub('remote', 1, 1000 - 25, 0.3), v: 36 };
    let b = run(r, [car], 30);
    expect(b).toHaveLength(1);
    expect(b[0].side).toBe(0);
    expect(b[0].closing).toBeGreaterThan(4);
    expect(b[0].level).toBe('caution');
    b = run(r, [car], 120, OPEN, 1000 + 30 * DT * 30);
    expect(b[0].level).toBe('danger');
  });

  it('left behind / right alongside: the side follows Δd, alongside is danger', () => {
    const r = new RearRadar();
    const b = run(r, [{ s: sub('remote', 1, 1000 - 25, -3), v: 30 }, { s: sub('remote', 2, 1000 - 2, 2.5), v: 30 }], 10);
    const left = b.find((x) => x.id === 1)!;
    const right = b.find((x) => x.id === 2)!;
    expect(left.side).toBe(-1);
    expect(left.level).toBe('info');
    expect(right.side).toBe(1);
    expect(right.level).toBe('danger');
    expect(r.edgeLevels()).toEqual([null, 'danger']);
  });

  it('closed course: Δs wraps (s = 5 vs s = L − 10 → −15)', () => {
    const course = { length: 1800, closed: true };
    expect(alongDelta(1790, 5, course)).toBeCloseTo(-15);
    expect(alongDelta(5, 1790, course)).toBeCloseTo(15);
    const r = new RearRadar();
    const b = r.update({ sU: 5, d: 0 }, course, [sub('remote', 1, 1790, 0)], 1, DT, true);
    expect(b).toHaveLength(1);
    expect(b[0].ds).toBeCloseTo(-15);
  });

  it('out of range: further back than RANGE or ahead of ALONGSIDE_FRONT', () => {
    const r = new RearRadar();
    const b = r.update({ sU: 1000, d: 0 }, OPEN, [sub('remote', 1, 1000 - REAR.RANGE - 1, 0), sub('remote', 2, 1000 + REAR.ALONGSIDE_FRONT + 1, 0)], 2, DT, true);
    expect(b).toHaveLength(0);
  });
});

describe('RearRadar: no false alarm from the other leg of a hairpin / a stacked deck (along-road, not world distance)', () => {
  it.each(COURSES.map((c) => [c.id]))('%s: the car closest in the world but over RANGE back along the road is not on the radar', (id) => {
    const c = getCourseById(id)!;
    const track = courseTrack(c);
    const p = createTrackPoint();
    const step = 2;
    const pts: { s: number; x: number; z: number }[] = [];
    for (let s = 0; s < track.length; s += step) {
      track.sampleAt(s, p);
      pts.push({ s, x: p.x, z: p.z });
    }
    // the closest pair in the world that is more than the radar range apart along the road (hairpin legs)
    let best = { self: 0, other: 0, dist: Infinity };
    for (const a of pts) {
      for (const b of pts) {
        const back = track.closed ? alongDelta(a.s, b.s, track) : a.s - b.s;
        if (back <= REAR.RANGE + 10 || back > 600) continue;
        const dist = Math.hypot(a.x - b.x, a.z - b.z);
        if (dist < best.dist) best = { self: a.s, other: b.s, dist };
      }
    }
    // closer in the world than along the road (skyline: the decks cross, under a metre apart)
    expect(best.dist).toBeLessThan(REAR.RANGE + 20);
    if (id === 'skyline') expect(best.dist).toBeLessThan(5);
    const r = new RearRadar();
    const blips = r.update({ sU: best.self, d: 0 }, { length: track.length, closed: track.closed }, [sub('remote', 1, best.other, 0)], 1, DT, true);
    expect(blips).toHaveLength(0);
    // the same car right behind along the road does show
    expect(r.update({ sU: best.self, d: 0 }, { length: track.length, closed: track.closed }, [sub('remote', 1, best.self - 20, 0)], 1, DT, true)).toHaveLength(1);
  });
});

describe('RearRadar: ghosts and traffic filters', () => {
  it('ghosts are shown as positions only — never a warning colour, even alongside', () => {
    const r = new RearRadar();
    const b = run(r, [{ s: sub('ghost', 0, 1000 - 2, 2), v: 40 }, { s: sub('topGhost', 1, 1000 - 20, 0), v: 45 }], 20);
    expect(b).toHaveLength(2);
    for (const x of b) expect(x.level).toBe('ghost');
    expect(r.edgeLevels()).toEqual([null, null]);
  });

  it('traffic dropping back after being overtaken stays off; alongside it shows as danger', () => {
    const r = new RearRadar();
    // slower than the own car: moving away behind
    expect(run(r, [{ s: sub('traffic', 3, 1000 - 8, 0), v: 20 }], 30)).toHaveLength(0);
    const r2 = new RearRadar();
    const b = run(r2, [{ s: sub('traffic', 4, 1000 - 1, 3.5), v: 29 }], 5);
    expect(b).toHaveLength(1);
    expect(b[0].level).toBe('danger');
  });

  it('a bosozoku closing in from behind shows (caution or more)', () => {
    const r = new RearRadar();
    const b = run(r, [{ s: sub('bosozoku', 5, 1000 - 25, 0), v: 40 }], 30);
    expect(b).toHaveLength(1);
    expect(['caution', 'danger']).toContain(b[0].level);
  });
});

describe('RearRadar: smoothing, hysteresis, limits', () => {
  it('first frame closing 0, then approaches the true closing speed (τ = CLOSING_TAU)', () => {
    const r = new RearRadar();
    const s = sub('remote', 1, 950, 0);
    r.update({ sU: 1000, d: 0 }, OPEN, [s], 1, DT, true);
    expect(r.blips[0].closing).toBe(0);
    const b = run(r, [{ s, v: 35 }], Math.round((REAR.CLOSING_TAU * 4) / DT));
    expect(b[0].closing).toBeGreaterThan(4.7);
    expect(b[0].closing).toBeLessThan(5.05);
  });

  it('a level only goes down after LEVEL_HOLD', () => {
    const r = new RearRadar();
    const car = { s: sub('remote', 1, 1000 - 2, 2), v: 30 };
    run(r, [car], 3);
    expect(r.blips[0].level).toBe('danger');
    // drops back to info range: still danger for LEVEL_HOLD
    car.s.sU -= 40;
    car.s.d = 0;
    car.v = 30;
    const holdFrames = Math.floor(REAR.LEVEL_HOLD / DT) - 2;
    const self0 = 1000 + 30 * DT * 3;
    let self = self0;
    for (let i = 0; i < holdFrames; i++) {
      self += 30 * DT;
      car.s.sU += 30 * DT;
      r.update({ sU: self, d: 0 }, OPEN, [car.s], 1, DT, true);
    }
    expect(r.blips[0].level).toBe('danger');
    for (let i = 0; i < 6; i++) {
      self += 30 * DT;
      car.s.sU += 30 * DT;
      r.update({ sU: self, d: 0 }, OPEN, [car.s], 1, DT, true);
    }
    expect(r.blips[0].level).toBe('info');
  });

  it('at most MAX_BLIPS, nearest first; inactive → empty; the same array is reused', () => {
    const r = new RearRadar();
    const list = [50, 10, 30, 5, 40, 20].map((back, i) => sub('remote', i, 1000 - back, 0));
    const a = r.update({ sU: 1000, d: 0 }, OPEN, list, list.length, DT, true);
    expect(a.map((b) => -b.ds)).toEqual([5, 10, 20, 30]);
    expect(a.length).toBe(REAR.MAX_BLIPS);
    const b = r.update({ sU: 1000, d: 0 }, OPEN, list, list.length, DT, true);
    expect(b).toBe(a);
    expect(r.update({ sU: 1000, d: 0 }, OPEN, list, list.length, DT, false)).toHaveLength(0);
  });

  it('?rear= parsing and the panel mapping (own car at the bottom, far back narrower)', () => {
    expect(parseRearView('mirror')).toBe('mirror');
    expect(parseRearView('x')).toBeNull();
    const near = blipPosition(0, 0);
    const far = blipPosition(-REAR.RANGE, 0);
    expect(near.y).toBeGreaterThan(far.y);
    expect(near.x).toBeCloseTo(0.5);
    expect(blipPosition(-REAR.RANGE, REAR.LAT_RANGE).x - 0.5).toBeLessThan(blipPosition(0, REAR.LAT_RANGE).x - 0.5);
  });
});
