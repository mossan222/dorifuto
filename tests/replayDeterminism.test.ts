// v1.8 replay (docs/SPEC_REPLAY_AND_PHOTO.md 2.2 / 2.3 / 6.1): a run recorded as an input tape and re-simulated
// on a fresh RaceSim gives exactly the same state (4 courses × 2 modes, bosozoku, READY pre-steer, a reused
// sim, crash / course-out / DNF), and a tape that no longer matches falls back to position playback.
import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/config/tuning';
import { COURSES, getCourseById } from '../src/courses';
import type { GameMode } from '../src/gameplay/GameMode';
import { RaceSim } from '../src/gameplay/RaceSim';
import { decodeTape, encodeTape } from '../src/gameplay/ReplayTape';
import { ReplaySession, type ReplaySource } from '../src/gameplay/ReplaySession';
import { driveRun, type DrivenRun } from './replayFixture';

function source(run: DrivenRun, course = run.course): ReplaySource {
  return { origin: 'last', course, mode: run.tape.mode, tape: run.tape, record: run.record, timeMs: run.tape.timeMs, outcome: run.tape.outcome };
}

/** Plays the tape part of a session (live) and returns it. */
function playTape(src: ReplaySource): ReplaySession {
  const s = new ReplaySession(src);
  while (s.step < s.tapeSteps && s.mode === 'live') s.stepLive();
  return s;
}

function expectSame(a: RaceSim, b: RaceSim): void {
  expect(a.car).toEqual(b.car);
  expect({ s: a.tracker.s, sU: a.tracker.sU, d: a.tracker.d }).toEqual({ s: b.tracker.s, sU: b.tracker.sU, d: b.tracker.d });
  expect(a.timing.splits).toEqual(b.timing.splits);
  expect(a.damage.hp).toBe(b.damage.hp);
  expect(a.run).toEqual(b.run);
  expect(a.traffic.cars).toEqual(b.traffic.cars);
}

describe('replay: re-simulation of the input tape', () => {
  const modes: GameMode[] = ['timeattack', 'survival'];
  for (const course of COURSES) {
    for (const mode of modes) {
      it(`${course.id} ${mode}: identical end state, no fallback`, () => {
        const run = driveRun(course, { mode, seed: 11, maxTime: 200 });
        const s = playTape(source(run));
        expect(s.mode).toBe('live');
        expect(s.fellBack).toBe(false);
        expect(s.step).toBe(run.tape.steps);
        expectSame(s.sim, run.sim);
        // the tail plays on to the end and pauses there
        while (s.stepLive());
        expect(s.paused).toBe(true);
        expect(s.atEnd).toBe(true);
      }, 60000);
    }
  }

  it('bosozoku on (skyline), READY pre-steer, encode → decode → replay', () => {
    const sky = getCourseById('skyline')!;
    const course = { ...sky, bosozoku: { sRange: [300, 700] as [number, number] } };
    const run = driveRun(course, { seed: 3, bosozoku: 'on', readySteps: 60, maxTime: 60, rng: 5 });
    expect(run.tape.carSteer0).toBeGreaterThan(0);
    const tape = decodeTape(encodeTape(run.tape), { courseId: course.id, courseVersion: course.version })!;
    expect(tape).not.toBeNull();
    const s = playTape({ ...source(run), tape });
    expect(s.fellBack).toBe(false);
    expect(s.sim.bosozoku).not.toBeNull();
    expectSame(s.sim, run.sim);
  }, 60000);

  it('a run on a reused sim (the game caches one per course) replays on a fresh one', () => {
    const c = getCourseById('midtown')!;
    const shared = new RaceSim(c, undefined, { traffic: true, trafficSeed: 1, bosozoku: 'off' });
    driveRun(c, { sim: shared, seed: 1, maxTime: 20 });
    const run = driveRun(c, { sim: shared, seed: 2, maxTime: 200, rng: 3 });
    const s = playTape(source(run));
    expect(s.fellBack).toBe(false);
    expectSame(s.sim, run.sim);
  }, 60000);

  for (const [t, want] of [[5, 'courseOut'], [10, 'crash']] as const) {
    it(`${want} runs replay to the same wreck (moonridge)`, () => {
      const run = driveRun(getCourseById('moonridge')!, { mode: 'survival', wallFrom: t, wallSide: -1, maxTime: 40, drift: 0 });
      expect(run.tape.outcome).toBe(want);
      const s = playTape(source(run));
      expect(s.fellBack).toBe(false);
      expect(s.sim.run.outcome).toBe(want);
      expectSame(s.sim, run.sim);
      // the wreck tail runs on without the clock
      const el = s.sim.run.elapsed;
      while (s.stepLive());
      expect(s.sim.run.elapsed).toBe(el);
      expect(s.atEnd).toBe(true);
    }, 60000);
  }

  it('DNF (time limit) replays as a DNF', () => {
    const run = driveRun(getCourseById('moonridge')!, { maxTime: 15, rng: 3 }); // rng 3: no course-out within 15 s (v1.9 rail breach)
    expect(run.tape.outcome).toBe('dnf');
    const s = playTape(source(run));
    expect(s.fellBack).toBe(false);
    expect(s.sim.run.dnf).toBe(true);
    expect(s.sim.run.outcome).toBe('dnf');
  }, 60000);

  it('bot runs (?bot=1) store no intents and replay through the autopilot', () => {
    const c = getCourseById('bayside')!;
    const run = driveRun(c, { bot: true, maxTime: 200 });
    expect(run.tape.intents.length).toBe(0);
    const tape = decodeTape(encodeTape(run.tape))!;
    const s = playTape({ ...source(run), tape });
    expect(s.fellBack).toBe(false);
    expectSame(s.sim, run.sim);
  }, 60000);

  it('a tape that no longer matches its record falls back to position playback (automatically)', () => {
    const c = getCourseById('bayside')!;
    const run = driveRun(c, { maxTime: 200 });
    const bad = { ...run.tape, intents: run.tape.intents.slice() };
    const from = Math.floor(bad.steps / 2);
    bad.intents.fill(4 | 1, from, from + 240); // a second of hard left at half distance
    const s = new ReplaySession({ ...source(run), tape: bad });
    let n = 0;
    while (s.stepLive()) n++;
    expect(s.fellBack).toBe(true);
    expect(s.mode).toBe('pose');
    expect(s.divergedAt).toBeGreaterThan(from);
    expect(s.divergedAt! - from).toBeLessThan(400);
    // the clock carries on from where it diverged, on the positions
    expect(s.time).toBeCloseTo(s.divergedAt! * FIXED_DT, 6);
    expect(s.showingPose).toBe(true);
    expect(s.viewSim).toBe(s.poseSim);
    s.advancePose(1);
    expect(s.time).toBeCloseTo(s.divergedAt! * FIXED_DT + 1, 6);
    expect(n).toBeGreaterThan(0);
  }, 60000);

  it('a tuning-like change (another mode on the tape) is caught at the end check too', () => {
    const c = getCourseById('midtown')!;
    const run = driveRun(c, { mode: 'survival', maxTime: 200 });
    const moved = { ...run.tape, endX: run.tape.endX + 5 };
    const s = playTape({ ...source(run), tape: moved, record: null });
    // no record to fall back to: stays live, but the divergence is reported
    expect(s.divergedAt).toBe(run.tape.steps);
    expect(s.mode).toBe('live');
  }, 60000);
});

describe('replay session: seeking', () => {
  const c = getCourseById('bayside')!;
  const run = driveRun(c, { maxTime: 200, seed: 4 });

  it('drag previews on the positions, release catches up in budgeted slices to the same state', () => {
    let clock = 0;
    const s = new ReplaySession(source(run), { now: () => clock });
    for (let i = 0; i < 600; i++) s.stepLive();
    s.drag(20);
    expect(s.showingPose).toBe(true);
    expect(s.time).toBe(20);
    expect(s.stepLive()).toBe(false); // nothing re-simulated while dragging
    s.endDrag();
    expect(s.target).toBe(Math.round(20 / FIXED_DT));
    // every call runs 16 steps then sees the budget gone (the clock jumps 10 ms per read)
    let calls = 0;
    const read = () => (clock += 10);
    const s2 = s as unknown as { now: () => number };
    s2.now = read;
    while (!s.catchUp(4)) calls++;
    expect(calls).toBeGreaterThan(10);
    expect(s.target).toBeNull();
    expect(s.showingPose).toBe(false);
    const ref = new ReplaySession(source(run));
    for (let i = 0; i < Math.round(20 / FIXED_DT); i++) ref.stepLive();
    expect(s.sim.car).toEqual(ref.sim.car);
    // backwards: from the grid again, same state
    s.seek(5);
    while (!s.catchUp(Infinity));
    const ref2 = new ReplaySession(source(run));
    for (let i = 0; i < Math.round(5 / FIXED_DT); i++) ref2.stepLive();
    expect(s.sim.car).toEqual(ref2.sim.car);
    expect(s.sim.traffic.cars).toEqual(ref2.sim.traffic.cars);
  }, 60000);

  it('speed, pause, frame steps, the end and restart', () => {
    const s = new ReplaySession(source(run));
    expect(s.rate).toBe(1);
    s.changeSpeed(-1);
    expect(s.rate).toBe(0.5);
    s.changeSpeed(-1);
    s.changeSpeed(-1);
    expect(s.rate).toBe(0.25);
    s.changeSpeed(1);
    s.changeSpeed(1);
    s.changeSpeed(1);
    s.changeSpeed(1);
    expect(s.rate).toBe(2);
    s.togglePause();
    expect(s.rate).toBe(0);
    expect(s.stepLive()).toBe(false);
    s.frameStep(1);
    while (!s.catchUp(Infinity));
    expect(s.step).toBe(4);
    s.frameStep(-1);
    while (!s.catchUp(Infinity));
    expect(s.step).toBe(0);
    s.togglePause();
    s.seek(s.duration);
    while (!s.catchUp(Infinity));
    expect(s.atEnd).toBe(true);
    expect(s.stepLive()).toBe(false);
    expect(s.paused).toBe(true);
    s.togglePause(); // at the end: from the start
    expect(s.step).toBe(0);
    expect(s.paused).toBe(false);
  }, 60000);

  it('position-only sources (old PB, online #1) seek at once and play on the pose clock', () => {
    const s = new ReplaySession({ origin: 'top', course: c, mode: 'survival', tape: null, record: run.record, timeMs: run.tape.timeMs, outcome: 'goal', name: 'X' });
    expect(s.mode).toBe('pose');
    expect(s.duration).toBeCloseTo(run.record.duration, 6);
    expect(s.sim.traffic.count).toBe(0);
    s.seek(10);
    expect(s.time).toBe(10);
    s.advancePose(0.5);
    expect(s.time).toBeCloseTo(10.5, 9);
    s.seek(1e9);
    s.advancePose(0.1);
    expect(s.paused).toBe(true);
  });
});
