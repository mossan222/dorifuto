// Start intro on the real courses (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 3.5 / 6.2): on every course's grid,
// for both views and every timeline (full / short retry / room race), the checked path stays inside the
// wall lines − WALL_MARGIN, ≥ MIN_CLEAR over the road and (MOONRIDGE) the terrain with a clear sight line to
// the car, ≥ 1 m under any upper deck (SKYLINE) — without falling back — and the traffic / bosozoku of 20
// random layouts never stand within OBSTACLE_CLEAR of it.
import { describe, expect, it } from 'vitest';
import { clearCamera } from '../src/camera/cameraClearance';
import { createIntroPoint, introPoint, localToWorld, planIntro, trackSurfaceAt, type IntroEnv, type IntroKind, type IntroPlan, type IntroTarget } from '../src/camera/introPath';
import { INTRO } from '../src/config/introCam';
import { COURSES } from '../src/courses';
import { findHairpins } from '../src/gameplay/CourseRules';
import { RaceSim } from '../src/gameplay/RaceSim';
import type { TrafficPose } from '../src/gameplay/Traffic';
import { decksCovering, type DeckCover } from '../src/physics/track/Stacking';
import { createTrackFrame, createTrackPoint } from '../src/physics/track/Track';
import { TougeTerrainLayout } from '../src/render/builders/TougeTerrainLayout';

const KINDS: IntroKind[] = ['full', 'short', 'mp'];
const TARGETS: IntroTarget[] = ['chase', 'cockpit'];
const frame = createTrackFrame();
const sframe = createTrackFrame();
const tp = createTrackPoint();

function gridEnv(sim: RaceSim, ground: ((x: number, z: number) => number) | null): IntroEnv {
  const track = sim.track;
  const car = sim.car;
  const s0 = sim.tracker.s;
  const d0 = sim.tracker.d;
  track.sampleAt(s0, tp);
  // the draw pose y of Game.computePose on the grid
  const y = tp.y - d0 * Math.sin(tp.bank) + sim.jumps.surface(s0);
  const obstacles: { x: number; z: number }[] = [];
  const p: TrafficPose = { active: false, s: 0, d: 0, heading: 0, x: 0, z: 0, signal: 0 };
  for (let i = 0; i < sim.traffic.count; i++) {
    if (!sim.traffic.isActive(i)) continue;
    sim.traffic.poseAt(i, sim.tw, p);
    if (p.active) obstacles.push({ x: p.x, z: p.z });
  }
  return {
    x: car.x,
    y,
    z: car.z,
    heading: car.heading,
    s0,
    d0,
    project: (x, z) => track.project(x, z, s0, frame),
    wallLeft: (s) => track.wallLeft(s),
    wallRight: (s) => track.wallRight(s),
    surface: (x, z) => trackSurfaceAt(track, x, z, s0, ground, sframe),
    ground,
    obstacles,
  };
}

const sims = new Map<string, { sim: RaceSim; ground: ((x: number, z: number) => number) | null }>();
function courseSim(id: string) {
  let e = sims.get(id);
  if (!e) {
    const course = COURSES.find((c) => c.id === id)!;
    const sim = new RaceSim(course, undefined, { traffic: false });
    let ground: ((x: number, z: number) => number) | null = null;
    if (course.scenery.theme === 'touge') {
      const layout = new TougeTerrainLayout({ track: sim.track, hairpins: findHairpins(course), seed: course.scenery.seed });
      ground = (x, z) => layout.heightAt(x, z);
    }
    e = { sim, ground };
    sims.set(id, e);
  }
  return e;
}

/** World camera point of a plan at q. */
function camAt(plan: IntroPlan, env: IntroEnv, q: number) {
  const p = introPoint(plan, q, createIntroPoint());
  const w = { x: 0, y: 0, z: 0 };
  localToWorld(env, p.x, p.y, p.z, w);
  return w;
}

describe('start intro on the four courses (3.5)', () => {
  it('there are four courses: BAYSIDE / MIDTOWN / SKYLINE / MOONRIDGE', () => {
    expect(COURSES.map((c) => c.id).sort()).toEqual(['bayside', 'midtown', 'moonridge', 'skyline']);
  });

  for (const course of COURSES) {
    it(`${course.name}: walls, road, terrain, sight line and upper decks — every view × timeline`, () => {
      const { sim, ground } = courseSim(course.id);
      sim.reset();
      const env = gridEnv(sim, ground);
      const track = sim.track;
      const decks: DeckCover[] = [];
      for (const target of TARGETS) {
        for (const kind of KINDS) {
          const tag = `${course.id} ${target} ${kind}`;
          const plan = planIntro(kind, target, env);
          expect(plan.fallback, tag).toBe(false);
          expect(plan.valid, tag).toBe(true);
          const n = 4 * INTRO.SAMPLES; // the samples and three points between each
          for (let i = 0; i <= n; i++) {
            const q = plan.q0 + ((plan.q1 - plan.q0) * i) / n;
            const onSample = i % 4 === 0;
            const tol = onSample ? 1e-6 : 0.1;
            const c = camAt(plan, env, q);
            // ① inside the wall lines − margin
            const f = track.project(c.x, c.z, env.s0, frame);
            expect(f.d, `${tag} q ${q.toFixed(3)} left`).toBeGreaterThanOrEqual(track.wallLeft(f.s) + INTRO.WALL_MARGIN - tol);
            expect(f.d, `${tag} q ${q.toFixed(3)} right`).toBeLessThanOrEqual(track.wallRight(f.s) - INTRO.WALL_MARGIN + tol);
            // ② over the road (③ MOONRIDGE: the terrain around it and under the sight line, via the chase rule)
            const sy = env.surface!(c.x, c.z);
            if (sy !== null) expect(c.y, `${tag} q ${q.toFixed(3)} road`).toBeGreaterThanOrEqual(sy + INTRO.MIN_CLEAR - tol);
            if (onSample) {
              const probe = { ...c };
              clearCamera(probe, env, env.surface, env.ground, INTRO.MIN_CLEAR);
              expect(probe.y - c.y, `${tag} q ${q.toFixed(3)} terrain / sight line`).toBeLessThanOrEqual(1e-6);
              expect(Math.hypot(probe.x - c.x, probe.z - c.z)).toBeLessThan(1e-9);
            }
            // ④ grade-separated decks (SKYLINE): never up against an upper deck
            const k = decksCovering(track, c.x, c.z, env.s0, decks);
            for (let j = 0; j < k; j++) {
              if (decks[j].y > c.y - 1) expect(decks[j].y - c.y, `${tag} q ${q.toFixed(3)} upper deck`).toBeGreaterThanOrEqual(1);
            }
          }
          // the camera stays near the car (no wild swings): within 8 m of it, ≥ 1 m away
          for (let i = 0; i <= INTRO.SAMPLES; i++) {
            const q = plan.q0 + ((plan.q1 - plan.q0) * i) / INTRO.SAMPLES;
            const c = camAt(plan, env, q);
            const r = Math.hypot(c.x - env.x, c.z - env.z);
            expect(r, tag).toBeLessThanOrEqual(8);
            expect(r, tag).toBeGreaterThanOrEqual(1);
          }
        }
      }
    });
  }

  it('MOONRIDGE: orbits on the right (the wider side from the left lane)', () => {
    const { sim, ground } = courseSim('moonridge');
    sim.reset();
    const env = gridEnv(sim, ground);
    expect(ground).not.toBeNull();
    expect(env.d0).toBeLessThan(0);
    expect(planIntro('full', 'chase', env).side).toBe(1);
  });

  it('traffic and bosozoku of 20 random layouts per course never come within 3 m of the path (no correction needed)', () => {
    for (const course of COURSES) {
      const sim = new RaceSim(course, undefined, { traffic: true, bosozoku: 'on' });
      const ground = courseSim(course.id).ground;
      for (let seed = 1; seed <= 20; seed++) {
        sim.setTrafficPlan(seed * 7919, 'on');
        sim.reset();
        const env = gridEnv(sim, ground);
        const free = planIntro('full', 'chase', { ...env, obstacles: [] });
        for (const target of TARGETS) {
          for (const kind of KINDS) {
            const plan = planIntro(kind, target, env);
            const tag = `${course.id} seed ${seed} ${target} ${kind}`;
            expect(plan.fallback, tag).toBe(false);
            if (kind === 'full' && target === 'chase') expect(plan.k, tag).toEqual(free.k);
            for (let i = 0; i <= INTRO.SAMPLES; i++) {
              const c = camAt(plan, env, plan.q0 + ((plan.q1 - plan.q0) * i) / INTRO.SAMPLES);
              for (const o of env.obstacles) expect(Math.hypot(o.x - c.x, o.z - c.z), tag).toBeGreaterThanOrEqual(INTRO.OBSTACLE_CLEAR);
            }
          }
        }
      }
    }
  }, 30_000); // 4 courses × 20 layouts × 6 plans: several seconds when the whole suite runs in parallel
});
