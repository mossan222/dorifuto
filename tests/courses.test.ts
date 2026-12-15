// Course validity rules (SPEC 2.8), run for every registered course, plus broken data that must make
// each rule fire (TASKS 5-1) and the grade-separated crossing rules (SPEC 2.8-5, v1.2).
import { describe, expect, it } from 'vitest';
import { TRACK, trackConfigFor } from '../src/config/track';
import { COURSES, getCourse, getCourseById } from '../src/courses';
import { bayside } from '../src/courses/bayside';
import type { CourseDef, JumpDef, PathSeg } from '../src/courses/CourseTypes';
import { findHairpins, validateCourse } from '../src/gameplay/CourseRules';
import { Track } from '../src/physics/track/Track';

describe('course registry', () => {
  it('getCourse is 1-based and clamps', () => {
    expect(getCourse(1)).toBe(COURSES[0]);
    expect(getCourse(0)).toBe(COURSES[0]);
    expect(getCourse(99)).toBe(COURSES[COURSES.length - 1]);
    expect(getCourse(NaN)).toBe(COURSES[0]);
    expect(getCourseById('bayside')).toBe(COURSES[0]);
  });

  it('ids are unique; the four courses are registered in order (?course=4 = the touge)', () => {
    expect(new Set(COURSES.map((c) => c.id)).size).toBe(COURSES.length);
    expect(COURSES.map((c) => c.id)).toEqual(['bayside', 'midtown', 'skyline', 'moonridge']);
    expect(getCourse(4).id).toBe('moonridge');
  });

  it('only the touge overrides the track config: the other courses keep TRACK itself (geometry / rules unchanged)', () => {
    for (const c of COURSES) {
      if (c.id === 'moonridge') continue;
      expect(c.track, c.id).toBeUndefined();
      expect(trackConfigFor(c), c.id).toBe(TRACK);
      expect(Track.fromSource(c).halfWidth, c.id).toBeCloseTo((c.lanes * TRACK.LANE_WIDTH) / 2 + TRACK.SHOULDER_WIDTH, 9);
    }
  });
});

for (const c of COURSES) {
  describe(`course ${c.id} (SPEC 2.8)`, () => {
    it('passes every rule', () => {
      expect(validateCourse(c)).toEqual([]);
    });

    it('spline curvature never exceeds the data radius (exact tangents, SPEC 2.3)', () => {
      const t = Track.fromSource(c);
      let maxK = 0;
      for (let k = 0; k < t.x.length; k++) maxK = Math.max(maxK, Math.abs(t.kappa[k]));
      const minDataR = Math.min(...c.path.map((p) => (p.kind === 'arc' ? p.radius : Infinity)));
      expect(1 / maxK).toBeGreaterThan(minDataR * 0.98);
    });
  });
}

describe('course data (SPEC 8.3 / 8.4)', () => {
  it('midtown v2: two R60 180° hairpins, lap of ≈ 1863 m (#9 40 → 90 m, SPEC 13.8)', () => {
    const c = getCourseById('midtown')!;
    const hp = findHairpins(c);
    expect(hp.map((h) => [h.minRadius, h.angle])).toEqual([
      [60, 180],
      [60, 180],
    ]);
    expect(Track.fromSource(c).length).toBeCloseTo(1862.8, 0);
  });

  it('skyline: JCT hairpin (R65 −180°) and the 360° loop (R65→85) passing over its approach', () => {
    const c = getCourseById('skyline')!;
    const hp = findHairpins(c);
    expect(hp.map((h) => [h.minRadius, h.angle])).toEqual([
      [65, -180],
      [65, 360],
    ]);
    expect(c.lanes).toBe(4);
    expect(c.extraLanes?.map((x) => x.side)).toEqual(['left', 'right']);
    // the right merge starts at the hairpin exit
    expect(c.extraLanes![1].sStart - hp[0].sEnd).toBeLessThan(10);
    // the loop crosses its own approach straight: a sample of the approach and one of the loop's last
    // quarter coincide in plan view, ≥ CROSS_CLEARANCE apart vertically
    const t = Track.fromSource(c);
    const loop = hp[1];
    let best = { h: Infinity, dy: 0, a: 0, b: 0 };
    for (let a = loop.sStart - 120; a < loop.sStart; a += 1) {
      for (let b = loop.sEnd - 135; b < loop.sEnd; b += 1) {
        const ia = Math.round(a / t.ds);
        const ib = Math.round(b / t.ds);
        const h = Math.hypot(t.x[ia] - t.x[ib], t.z[ia] - t.z[ib]);
        if (h < best.h) best = { h, dy: t.y[ib] - t.y[ia], a, b };
      }
    }
    expect(best.h).toBeLessThan(1.5);
    expect(best.dy).toBeGreaterThanOrEqual(TRACK.CROSS_CLEARANCE);
  });
});

// ---- broken data: each rule must fire ----

const base: CourseDef = { ...bayside, id: 'test', gates: [], checkpoints: [700, 1450, 2120] };
const fires = (c: CourseDef, rule: string) => expect(validateCourse(c).some((m) => m.startsWith(`2.8-${rule}:`)), validateCourse(c).join('\n')).toBe(true);

/** Straight runs with a single arc group, open sprint. */
function sprint(path: PathSeg[], extra: Partial<CourseDef> = {}): CourseDef {
  const L = path.reduce((a, p) => a + (p.kind === 'straight' ? p.length : (p.radius * Math.abs(p.angle) * Math.PI) / 180), 0);
  return { ...base, path, checkpoints: [], goalS: L - 250, extraLanes: [], ...extra };
}

describe('rule violations fire (TASKS 5-1)', () => {
  it('the base copy of bayside is valid', () => {
    expect(validateCourse(base)).toEqual([]);
  });

  it('1: an R45 arc', () => {
    fires(sprint([{ kind: 'straight', length: 300 }, { kind: 'arc', radius: 45, angle: 60 }, { kind: 'straight', length: 400 }]), '1');
  });

  it('2: too steep', () => {
    fires(sprint([{ kind: 'straight', length: 100, rise: 9 }, { kind: 'straight', length: 500 }]), '2');
  });

  it('4: sprint without run-off', () => {
    fires({ ...base, goalS: 2700 }, '4');
  });

  it('5a: distant parts close at the same height (no grade separation)', () => {
    // out, U-turn (R80), back alongside 160 m away, then a 90° turn straight across the outbound leg
    const path: PathSeg[] = [
      { kind: 'straight', length: 400 },
      { kind: 'arc', radius: 80, angle: 180 },
      { kind: 'straight', length: 200 },
      { kind: 'arc', radius: 80, angle: 90 },
      { kind: 'straight', length: 400 },
    ];
    fires(sprint(path), '5a');
  });

  it('5b: a crossing without clearance; the same crossing with ≥ 10 m clearance passes', () => {
    // straight approach, then a right spiral (R65 → 85) whose last quarter crosses the approach
    const loop = (rise: number): PathSeg[] => [
      { kind: 'straight', length: 300 },
      { kind: 'arc', radius: 65, angle: 90, rise },
      { kind: 'arc', radius: 70, angle: 90, rise },
      { kind: 'arc', radius: 80, angle: 90, rise },
      { kind: 'arc', radius: 85, angle: 90, rise },
      { kind: 'straight', length: 500 },
    ];
    fires(sprint(loop(1)), '5b');
    expect(validateCourse(sprint(loop(4)))).toEqual([]);
  });

  it('5c: a checkpoint gantry under the upper deck', () => {
    const path: PathSeg[] = [
      { kind: 'straight', length: 300 },
      { kind: 'arc', radius: 65, angle: 90, rise: 4 },
      { kind: 'arc', radius: 70, angle: 90, rise: 4 },
      { kind: 'arc', radius: 80, angle: 90, rise: 4 },
      { kind: 'arc', radius: 85, angle: 90, rise: 4 },
      { kind: 'straight', length: 500 },
    ];
    fires(sprint(path, { checkpoints: [235] }), '5c'); // the crossing is ≈ 65 m before the loop
  });

  it('6: gates closer than 150 m / bad lane', () => {
    fires({ ...base, gates: [{ s: 400, lane: 0 }, { s: 500, lane: 1 }] }, '6');
    fires({ ...base, gates: [{ s: 400, lane: 3 }] }, '6');
  });

  it('7: a jump on a curve, a gate right before the lip, a drop on a lap course', () => {
    fires({ ...base, jumps: [{ s: 1250 }] }, '7'); // inside the 135° right
    fires({ ...base, jumps: [{ s: 2400 }], gates: [{ s: 2380, lane: 1 }] }, '7');
    fires({ ...base, jumps: [{ s: 2400, drop: 4 }] }, '7');
    expect(validateCourse({ ...base, jumps: [{ s: 2400, drop: 1.5 }] })).toEqual([]);
  });

  it('10 (v1.3 gap): too long / too short, on a curve, fenced, CP / gate at the gap, CP on the lowered deck, window vs bosozoku', () => {
    const gap = (o: Partial<JumpDef> = {}): JumpDef[] => [{ s: 2360, kind: 'gap', gap: 40, ...o }];
    expect(validateCourse({ ...base, jumps: gap() })).toEqual([]); // bayside's final straight: valid
    fires({ ...base, jumps: gap({ gap: 72 }) }, '10a'); // > GAP_MAX 70 (13.10)
    expect(validateCourse({ ...base, jumps: gap({ gap: 65 }) })).toEqual([]); // 13.10: up to min(70, flight(47 m/s) − 5)
    fires({ ...base, jumps: gap({ gap: 20 }) }, '10a');
    fires({ ...base, jumps: gap({ s: 1250 }) }, '10b'); // inside the 135° right
    fires({ ...base, jumps: gap({ fence: true }) }, '10c');
    fires({ ...base, jumps: gap({ drop: 4 }) }, '10c');
    fires({ ...base, jumps: gap(), checkpoints: [700, 1450, 2450] }, '10c'); // on the lowered landing deck
    fires({ ...base, jumps: gap(), checkpoints: [700, 1450, 2380] }, '10d'); // over the gap
    fires({ ...base, jumps: gap(), gates: [{ s: 2340, lane: 1 }] }, '10d'); // < JUMP_GATE_LEAD before the lip
    fires({ ...base, jumps: gap(), bosozoku: { sRange: [1500, 2200] } }, '10e'); // window from 2160
    // the kicker rule 7 does not apply to a gap (its 150 m straight / lowered deck are 10's)
    expect(validateCourse({ ...base, jumps: gap() }).some((m) => m.startsWith('2.8-7'))).toBe(false);
  });

  it('8: a hazard on the inside of a curve / too long / three of them', () => {
    // 135° right (κ < 0) from 1175: the outside is the left
    fires({ ...base, hazards: [{ sStart: 1250, sEnd: 1300, side: 'right' }] }, '8');
    fires({ ...base, hazards: [{ sStart: 2300, sEnd: 2450, side: 'left' }] }, '8');
    const ok = { sStart: 2320, sEnd: 2400, side: 'left' as const };
    fires({ ...base, hazards: [ok, ok, ok] }, '8');
    expect(validateCourse({ ...base, hazards: [ok] })).toEqual([]);
  });

  it('9: an R50 hairpin, and a hairpin right after a tight corner', () => {
    fires(sprint([{ kind: 'straight', length: 300 }, { kind: 'arc', radius: 50, angle: 180 }, { kind: 'straight', length: 500 }]), '9');
    fires(
      sprint([
        { kind: 'straight', length: 300 },
        { kind: 'arc', radius: 90, angle: -60 },
        { kind: 'straight', length: 40 },
        { kind: 'arc', radius: 60, angle: 180 },
        { kind: 'straight', length: 500 },
      ]),
      '9',
    );
    // a run of same-direction arcs counts as one corner (the 360° loop is a hairpin)
    const hp = findHairpins({
      path: [
        { kind: 'straight', length: 100 },
        { kind: 'arc', radius: 140, angle: 60 },
        { kind: 'arc', radius: 70, angle: 100 },
        { kind: 'arc', radius: 100, angle: -40 },
      ],
    });
    expect(hp).toHaveLength(1);
    expect(hp[0].angle).toBe(160);
    expect(hp[0].minRadius).toBe(70);
  });
});

// ---- SPEC_TOUGE_COURSE (v1.6): the fourth course, MOONRIDGE PASS ----

describe('moonridge (night touge downhill, SPEC_TOUGE_COURSE 2.2)', () => {
  const c = getCourseById('moonridge')!;

  it('name / layout data: 2 lanes, 200 m → 84 m, L ≈ 2839 m, 2599 m timed, medals 68 / 75 / 86', () => {
    expect(c.name).toBe('MOONRIDGE PASS');
    expect(c.subtitle).toBe('ムーンリッジ・パス');
    expect(c.type).toBe('sprint');
    expect(c.lanes).toBe(2);
    expect(c.scenery.theme).toBe('touge');
    expect(c.scenery.env).toBe('night');
    expect(c.bosozoku).toBeNull();
    expect(c.medals).toEqual({ gold: 68, silver: 75, bronze: 86 });
    expect(c.timeLimit).toBe(120);
    const t = Track.fromSource(c);
    expect(t.length).toBeCloseTo(2839.2, 0);
    expect(c.goalS! - c.startS).toBe(2599);
    expect(c.goalS! + 200).toBeLessThanOrEqual(t.length);
    expect(t.y[0]).toBeCloseTo(200, 6);
    expect(t.y[t.y.length - 1]).toBeCloseTo(84, 6);
    let maxGrade = 0;
    for (let k = 0; k < t.grade.length; k++) maxGrade = Math.max(maxGrade, Math.abs(t.grade[k]));
    expect(maxGrade).toBeLessThanOrEqual(0.08);
    // downhill sprint: every segment descends
    for (const seg of c.path) expect(seg.rise ?? 0, JSON.stringify(seg)).toBeLessThanOrEqual(0);
  });

  it('four alternating 180° hairpins R52 / R48 / R45 / R50; the 120° left is not a hairpin', () => {
    expect(findHairpins(c).map((h) => [h.minRadius, h.angle])).toEqual([
      [52, -180],
      [48, 180],
      [45, -180],
      [50, 180],
    ]);
  });

  it('per-course overrides (1.4): wall line 5.6 m, MIN_RADIUS 42, hairpins from R45 with a 60 m lead', () => {
    const cfg = trackConfigFor(c);
    expect(cfg).not.toBe(TRACK);
    expect(cfg).toMatchObject({ SHOULDER_WIDTH: 2.0, MIN_RADIUS: 42, HAIRPIN_MIN_DATA_RADIUS: 45, HAIRPIN_LEAD: 60 });
    expect(cfg.LANE_WIDTH).toBe(TRACK.LANE_WIDTH);
    const t = Track.fromSource(c);
    expect(t.halfWidth).toBeCloseTo(5.6, 9);
    let minR = Infinity;
    for (let k = 0; k < t.kappa.length; k++) minR = Math.min(minR, 1 / Math.abs(t.kappa[k]));
    expect(minR).toBeGreaterThanOrEqual(42);
    // the same data under the default rules: R45 < 55 (9), R45 < MIN_RADIUS 50 (1), hairpin leads < 100 m (9)
    const strict = validateCourse(c, TRACK);
    expect(strict.some((m) => m.startsWith('2.8-1:'))).toBe(true);
    expect(strict.some((m) => m.startsWith('2.8-9:') && m.includes('R45 < 55'))).toBe(true);
    expect(strict.some((m) => m.startsWith('2.8-9:') && m.includes('within 100 m'))).toBe(true);
  });

  it('switchback legs are grade-separated (2.8-5a), gates ≥ 150 m apart, hazard on the open outside of a right curve', () => {
    const t = Track.fromSource(c);
    // the closest pair of samples ≥ SEPARATION_ARC apart: < SEPARATION_DIST in plan, but ≥ CROSS_CLEARANCE apart in y
    let best = { h: Infinity, dy: 0 };
    for (let i = 0; i < t.x.length; i += 2) {
      for (let j = i + Math.ceil(TRACK.SEPARATION_ARC / t.ds); j < t.x.length; j += 2) {
        const h = Math.hypot(t.x[i] - t.x[j], t.z[i] - t.z[j]);
        if (h < best.h) best = { h, dy: Math.abs(t.y[i] - t.y[j]) };
      }
    }
    expect(best.h).toBeLessThan(TRACK.SEPARATION_DIST);
    expect(best.dy).toBeGreaterThanOrEqual(TRACK.CROSS_CLEARANCE);
    const gs = c.gates.map((g) => g.s).sort((a, b) => a - b);
    for (let i = 1; i < gs.length; i++) expect(gs[i] - gs[i - 1]).toBeGreaterThanOrEqual(150);
    expect(c.hazards).toEqual([{ sStart: 190, sEnd: 270, side: 'left' }]);
    // left-lane-only slow traffic: the right lane stays free
    expect(c.traffic.streams.map((s) => s.lane)).toEqual([0]);
    expect(c.traffic.laneChangeProb).toBe(0);
  });
});
