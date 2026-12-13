// Course validity rules (SPEC 2.8), run for every registered course, plus broken data that must make
// each rule fire (TASKS 5-1) and the grade-separated crossing rules (SPEC 2.8-5, v1.2).
import { describe, expect, it } from 'vitest';
import { TRACK } from '../src/config/track';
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

  it('ids are unique; the three courses are registered in order', () => {
    expect(new Set(COURSES.map((c) => c.id)).size).toBe(COURSES.length);
    expect(COURSES.map((c) => c.id)).toEqual(['bayside', 'midtown', 'skyline']);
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
