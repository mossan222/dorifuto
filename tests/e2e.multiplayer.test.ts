// SPEC 16.4 / 16.5 / 16.6 / 16.14 (TASKS 6-25): four RaceSims from the same trafficSeed (bots, starts spread
// over 0.1 s, the late ones jump their clock like a late load) driven by the shared wall clock all reach
// the goal; at the same game time every screen has the traffic in the same place (bumps aside); the order
// seen through the sent frames matches the final result.
import { describe, expect, it } from 'vitest';
import { MP } from '../src/config/mp';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import { autopilot, type AutopilotTrafficCar } from '../src/gameplay/Autopilot';
import { RaceSim } from '../src/gameplay/RaceSim';
import { FrameSender, simOutcome } from '../src/online/mp/FrameSender';
import { mpSteps } from '../src/online/mp/RaceClock';
import { decodeFrame, type FrameState } from '../src/online/mp/StateCodec';
import { standings } from '../src/online/mp/Standings';
import type { DriveInput } from '../src/physics/CarPhysics';

const course = getCourseById('bayside')!;
const SEED = 424242;
const N = 4;
const OFFSET_STEPS = [0, 4, 8, 12]; // ≤ 0.1 s

interface Bot {
  sim: RaceSim;
  inp: DriveInput;
  cars: AutopilotTrafficCar[];
  sender: FrameSender;
  frames: FrameState[];
  startAt: number;
  firstGoalT: number | null;
  /** True sU at T_MID. */
  sMid: number;
}

const T_MID = 20;

describe('E2E multiplayer (4 bots, same seed, shared clock)', () => {
  it('all reach the goal; same traffic at the same t; frame order = final order', () => {
    const bots: Bot[] = [];
    for (let k = 0; k < N; k++) {
      const sim = new RaceSim(course);
      sim.mode = 'timeattack';
      sim.setTrafficPlan(SEED, 'auto');
      sim.reset();
      const startAt = OFFSET_STEPS[k] * FIXED_DT;
      sim.startClockAt(startAt);
      bots.push({ sim, inp: { throttle: 0, brake: 0, steer: 0, drift: false }, cars: [], sender: new FrameSender(), frames: [], startAt, firstGoalT: null, sMid: Number.NaN });
    }
    // the plan is the same for everyone (seed → schedule → bosozoku draw)
    const counts = new Set(bots.map((b) => b.sim.traffic.count));
    expect(counts.size).toBe(1);
    expect(new Set(bots.map((b) => b.sim.bosozoku?.pattern ?? 'none')).size).toBe(1);

    let compared = 0;
    let maxDiff = 0;
    const frameDt = 1 / 60;
    for (let wall = 0; wall < 150; wall += frameDt) {
      for (const b of bots) {
        if (wall < b.startAt || b.sender.stopped) continue;
        const n = mpSteps(b.sim.tw, wall, FIXED_DT);
        for (let i = 0; i < n; i++) {
          const sim = b.sim;
          const out = simOutcome(sim);
          const timed = out === 'running';
          autopilot(sim.car, sim.tracker.frame, sim.track, timed ? sim.autopilotCars(b.cars) : null, b.inp, timed ? undefined : 20, undefined, undefined, sim.tracker.sU, sim.jumps);
          sim.step(b.inp, FIXED_DT, timed);
          if (Math.round(sim.tw / FIXED_DT) === Math.round(T_MID / FIXED_DT)) b.sMid = sim.tracker.sU;
          const f = b.sender.step(sim, b.inp.brake > 0, simOutcome(sim), wall);
          if (f) {
            const st = decodeFrame(JSON.parse(JSON.stringify(f)))!;
            b.frames.push(st);
            if (st.outcome === 'goal' && b.firstGoalT === null) b.firstGoalT = st.t;
          }
        }
      }
      // every running screen at the same step: the same traffic (scheduled position; bumps removed)
      const live = bots.filter((b) => wall >= b.startAt && simOutcome(b.sim) === 'running');
      if (live.length === N) {
        const idx = live.map((b) => Math.round(b.sim.tw / FIXED_DT));
        if (idx.every((x) => x === idx[0])) {
          const L = live[0].sim.track.length;
          const ref = live[0].sim.traffic.cars;
          for (const b of live.slice(1)) {
            const cs = b.sim.traffic.cars;
            for (let i = 0; i < cs.length; i++) {
              if (!cs[i].active || !ref[i].active) continue;
              let ds = Math.abs(cs[i].s - cs[i].sb - (ref[i].s - ref[i].sb));
              if (live[0].sim.track.closed) ds = Math.min(ds, Math.abs(ds - L));
              maxDiff = Math.max(maxDiff, ds, Math.abs(cs[i].d - cs[i].db - (ref[i].d - ref[i].db)));
            }
          }
          compared++;
        }
      }
      if (bots.every((b) => b.sender.stopped)) break;
    }
    expect(compared).toBeGreaterThan(1000);
    expect(maxDiff).toBeLessThan(1e-6);

    for (const b of bots) {
      expect(b.sim.run.outcome === 'running' && b.sim.timing.finished).toBe(true);
      expect(simOutcome(b.sim)).toBe('goal');
      // ~15 Hz while racing
      const raceS = b.sim.timing.finishTime - b.startAt;
      const racing = b.frames.filter((f) => f.outcome === 'running').length;
      expect(racing / raceS).toBeGreaterThan(14);
      expect(racing / raceS).toBeLessThan(16);
      // the last frame is a goal, sent MP_SEND_AFTER_END after it
      const last = b.frames[b.frames.length - 1];
      expect(last.outcome).toBe('goal');
      expect(last.t - b.firstGoalT!).toBeGreaterThanOrEqual(MP.MP_SEND_AFTER_END - 0.05);
      // the goal frame is sent on the goal step (not up to 8 steps later)
      expect(Math.abs(b.firstGoalT! - b.sim.timing.finishTime)).toBeLessThanOrEqual(FIXED_DT + 1e-9);
    }

    // the final result (goal times; the late starters carry their delay) …
    const final = standings(bots.map((b, k) => ({ uid: `b${k}`, slot: k, status: 'goal' as const, timeMs: Math.round(b.sim.timing.finishTime * 1000), sU: 0 })));
    // … equals the order of the goal frames as the others received them
    const byFrames = standings(bots.map((b, k) => ({ uid: `b${k}`, slot: k, status: 'goal' as const, timeMs: Math.round(b.firstGoalT! * 1000), sU: 0 })));
    expect(byFrames.map((s) => s.uid)).toEqual(final.map((s) => s.uid));
    // mid-race: the order from the frames is the order of the sims' own progress at that time
    const mid = (src: (b: Bot) => number) => standings(bots.map((b, k) => ({ uid: `b${k}`, slot: k, status: 'running' as const, timeMs: null, sU: src(b) }))).map((s) => s.uid);
    const frameAt = (b: Bot) => b.frames.find((f) => Math.abs(f.t - T_MID) < 1e-6)!.sU;
    for (const b of bots) expect(Math.abs(frameAt(b) - b.sMid)).toBeLessThanOrEqual(0.005 + 1e-9);
    expect(mid(frameAt)).toEqual(mid((b) => b.sMid));
  });
});
