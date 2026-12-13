// Frame-rate / input-method independence (SPEC 1.1 / 3.1 / 3.8): the main loop (core/FixedStep +
// READY countdown + Input.sample per fixed step) driven at 30 / 60 / 120 / 144 Hz and with frame
// drops gives the same speed and distance after the same race time, with the throttle key held or
// with auto-accel (touch UI). Mirrors Game.frame / ReadyState / PlayingState without Three.js.
import { describe, expect, it } from 'vitest';
import { RACE } from '../src/config/race';
import { FIXED_DT, MAX_FRAME_DT, MAX_SUBSTEPS } from '../src/config/tuning';
import { FixedStep } from '../src/core/FixedStep';
import { Input } from '../src/core/Input';
import type { CourseDef } from '../src/courses/CourseTypes';
import { RaceSim } from '../src/gameplay/RaceSim';
import { mulberry32 } from '../src/render/builders/layoutUtils';
import { carSpeed } from '../src/physics/CarPhysics';

const COURSE: CourseDef = {
  id: 'fps-straight',
  version: 1,
  name: 'fps-straight',
  subtitle: '',
  difficulty: 1,
  origin: { x: 0, y: 10, z: 0, heading: 0 },
  path: [{ kind: 'straight', length: 3000 }],
  type: 'sprint',
  lanes: 3,
  startS: 50,
  startLane: 1,
  goalS: 2900,
  checkpoints: [1500],
  gates: [],
  jumps: [{ s: 420, fence: true }],
  traffic: { seed: 1, streams: [], laneChangeProb: 0 },
  timeLimit: 120,
  medals: { gold: 60, silver: 70, bronze: 80 },
  scenery: { seed: 1, frontDensity: 0.5 },
};

type Method = 'manual' | 'auto';
/** Frame durations (s): a fixed refresh rate or a seeded jittery one (frame drops down to ~11 fps). */
type Frames = { hz: number } | { jitter: number };

/** Input changes at a race step (playing step index): brake, drift with steer. */
interface Action {
  step: number;
  brake?: boolean;
  drift?: boolean;
  steer?: -1 | 0 | 1;
}

interface Sample {
  v: number;
  dist: number;
  t: number;
  x: number;
  z: number;
  heading: number;
}

const STEER_X = { [-1]: 0.1, 0: 0.5, 1: 0.9 } as const;

function key(t: EventTarget, type: 'keydown' | 'keyup', code: string): void {
  t.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }));
}

/** Apply an action the way each input method would (keyboard keys vs touch pointers). */
function apply(a: Action, m: Method, t: EventTarget, inp: Input): void {
  if (a.brake !== undefined) {
    if (m === 'manual') key(t, a.brake ? 'keydown' : 'keyup', 'KeyS');
    else if (a.brake) inp.touch.down(2, 'brake');
    else inp.touch.up(2);
  }
  if (a.drift !== undefined) {
    if (m === 'manual') key(t, a.drift ? 'keydown' : 'keyup', 'Space');
    else if (a.drift) inp.touch.down(3, 'drift');
    else inp.touch.up(3);
  }
  if (a.steer !== undefined) {
    if (m === 'manual') {
      key(t, 'keyup', 'KeyA');
      key(t, 'keyup', 'KeyD');
      if (a.steer !== 0) key(t, 'keydown', a.steer < 0 ? 'KeyA' : 'KeyD');
    } else {
      inp.touch.up(1);
      if (a.steer !== 0) inp.touch.down(1, 'steer', STEER_X[a.steer]);
    }
  }
}

/**
 * One run through the real loop structure: READY countdown (real time, input sampled per step, car
 * parked) → GO → PLAYING steps. Samples the car after the given numbers of race steps.
 */
function run(frames: Frames, method: Method, sampleSteps: number[], actions: Action[] = [], clock = new FixedStep()): Map<number, Sample> {
  const target = new EventTarget();
  const inp = new Input(target);
  const sim = new RaceSim(COURSE, undefined, { traffic: false });
  const s0 = sim.tracker.sU;
  const rnd = 'jitter' in frames ? mulberry32(frames.jitter) : null;
  const frameDt = (): number => ('hz' in frames ? 1 / frames.hz : 1 / 144 + rnd!() * (0.09 - 1 / 144));
  const last = Math.max(...sampleSteps);
  const out = new Map<number, Sample>();
  const pending = [...actions].sort((a, b) => a.step - b.step);

  if (method === 'manual') key(target, 'keydown', 'KeyW'); // held through the countdown
  let state: 'ready' | 'playing' = 'ready';
  let countdown = 0;
  let raceSteps = 0;
  for (let guard = 0; raceSteps < last && guard < 100000; guard++) {
    const realDt = Math.min(frameDt(), MAX_FRAME_DT);
    // Game.syncTouch: auto-accel in READY / PLAYING with the touch UI
    inp.autoAccel = method === 'auto';
    clock.begin(realDt);
    while (clock.next()) {
      if (state === 'ready') {
        inp.sample(FIXED_DT);
        sim.car.steer = inp.drive.steer;
        continue;
      }
      while (pending.length > 0 && pending[0].step === raceSteps) apply(pending.shift()!, method, target, inp);
      inp.sample(FIXED_DT);
      sim.step(inp.drive, FIXED_DT, true);
      raceSteps++;
      if (sampleSteps.includes(raceSteps)) {
        const c = sim.car;
        out.set(raceSteps, { v: carSpeed(c), dist: sim.tracker.sU - s0, t: sim.t, x: c.x, z: c.z, heading: c.heading });
      }
      if (raceSteps >= last) break;
    }
    // ReadyState.update: GO after 3 countdown numbers of real time
    if (state === 'ready') {
      countdown += realDt;
      if (Math.floor(countdown / RACE.COUNT_STEP) >= 3) state = 'playing';
    }
  }
  return out;
}

const RATES: Frames[] = [{ hz: 30 }, { hz: 60 }, { hz: 120 }, { hz: 144 }, { jitter: 7 }];
const S3 = Math.round(3 / FIXED_DT);
const S10 = Math.round(10 / FIXED_DT);

describe('frame-rate independence (SPEC 1.1)', () => {
  it('straight, full throttle: same speed / distance at 3 s and 10 s for 30/60/120/144 Hz, frame drops, key or AUTO', () => {
    const ref = run({ hz: 60 }, 'manual', [S3, S10]);
    const r3 = ref.get(S3)!;
    const r10 = ref.get(S10)!;
    // sanity: really accelerating to near the cap along the straight
    expect(r3.v).toBeGreaterThan(30);
    expect(r10.v).toBeGreaterThan(45);
    expect(r10.dist).toBeGreaterThan(300);
    expect(r3.t).toBeCloseTo(3, 9);
    expect(r10.t).toBeCloseTo(10, 9);
    for (const fr of RATES) {
      for (const m of ['manual', 'auto'] as const) {
        const r = run(fr, m, [S3, S10]);
        expect(r.get(S3), `${JSON.stringify(fr)} ${m} @3s`).toEqual(r3);
        expect(r.get(S10), `${JSON.stringify(fr)} ${m} @10s`).toEqual(r10);
      }
    }
  });

  it('brake, drift (mini turbo), jump and landing: key vs touch / AUTO give the same run at every frame rate', () => {
    const at = (s: number): number => Math.round(s / FIXED_DT);
    const actions: Action[] = [
      { step: at(3.5), brake: true },
      { step: at(4.0), brake: false },
      { step: at(5.0), steer: 1 },
      { step: at(5.05), drift: true },
      { step: at(5.6), steer: -1 },
      { step: at(6.2), steer: 1 },
      { step: at(6.8), drift: false, steer: 0 },
    ];
    const steps = [at(4), at(5), at(7), at(10), at(14)];
    const ref = run({ hz: 60 }, 'manual', steps, actions);
    for (const fr of RATES) {
      for (const m of ['manual', 'auto'] as const) {
        const r = run(fr, m, steps, actions);
        for (const s of steps) expect(r.get(s), `${JSON.stringify(fr)} ${m} step ${s}`).toEqual(ref.get(s));
      }
    }
  });

  it('accumulator: every frame rate ≥ 10 fps runs exactly 120 steps per second of frame time', () => {
    expect(MAX_SUBSTEPS).toBe(12);
    for (const hz of [10, 12, 15, 24, 30, 50, 60, 90, 120, 144, 165, 240]) {
      const clock = new FixedStep();
      let steps = 0;
      const frames = Math.round(10 * hz);
      for (let i = 0; i < frames; i++) {
        clock.begin(1 / hz);
        while (clock.next()) steps++;
      }
      expect(Math.abs(steps - 1200), `${hz} Hz`).toBeLessThanOrEqual(1);
    }
  });

  it('the old 8-step cap lost time below 15 fps (12 fps → 80 % speed)', () => {
    const clock = new FixedStep(FIXED_DT, 8);
    let steps = 0;
    for (let i = 0; i < 120; i++) {
      clock.begin(1 / 12);
      while (clock.next()) steps++;
    }
    expect(steps).toBe(960);
  });

  it('a reset() inside a step leaves no negative backlog', () => {
    const clock = new FixedStep();
    clock.begin(5 * FIXED_DT + 0.001);
    expect(clock.next()).toBe(true);
    clock.reset();
    expect(clock.next()).toBe(false);
    expect(clock.alpha).toBe(0);
  });
});

describe('start reaction (SPEC 3.8)', () => {
  it('throttle is already 1 on the first race step, key held or AUTO, at any frame rate', () => {
    for (const fr of RATES) {
      for (const m of ['manual', 'auto'] as const) {
        const r = run(fr, m, [1]);
        const v = r.get(1)!.v;
        // one full-throttle step from rest: ENGINE_ACCEL·dt minus rolling drag
        expect(v, `${JSON.stringify(fr)} ${m}`).toBeGreaterThan(0.15);
      }
    }
  });
});
