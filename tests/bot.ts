// Shared E2E bot driver (not a test file): the autopilot drives a RaceSim from the grid until the goal
// (or a crash / course-out, or maxTime), with traffic avoidance optional and the course jumps passed in
// (SPEC 5.8 v1.1). Returns what the v1.1 E2E pass conditions need (SPEC 10.5).
import { FIXED_DT } from '../src/config/tuning';
import { autopilot, type AutopilotTrafficCar } from '../src/gameplay/Autopilot';
import type { RaceSim } from '../src/gameplay/RaceSim';
import type { DriveInput } from '../src/physics/CarPhysics';

export interface BotResult {
  hardHits: number;
  breaches: number;
  maxAbsD: number;
}

export function runBot(sim: RaceSim, avoid: boolean, maxTime: number, onStep?: () => void): BotResult {
  const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
  const cars: AutopilotTrafficCar[] = [];
  const r: BotResult = { hardHits: 0, breaches: 0, maxAbsD: 0 };
  for (let i = 0; i < maxTime / FIXED_DT && !sim.timing.finished && !sim.run.wrecked; i++) {
    const list = avoid ? sim.autopilotCars(cars) : null;
    autopilot(sim.car, sim.tracker.frame, sim.track, list, inp, undefined, undefined, undefined, sim.tracker.sU, sim.jumps);
    sim.step(inp, FIXED_DT, true);
    if (sim.wallHit.sev > 0.5) r.hardHits++;
    if (sim.wallHit.breach) r.breaches++;
    r.maxAbsD = Math.max(r.maxAbsD, Math.abs(sim.tracker.d));
    onStep?.();
  }
  // the game sets 'goal' in Game.finishRun; the sim only reports the timing
  if (sim.timing.finished && sim.run.outcome === 'running') sim.run.outcome = 'goal';
  return r;
}

/** Gang cars behind the player now (an overtaken bosozoku, SPEC 11.4). */
export function gangPassed(sim: RaceSim): number {
  let n = 0;
  for (const c of sim.traffic.cars) if (c.type === 'bosozoku' && sim.traffic.deltaS(c, sim.tracker.sU) < 0) n++;
  return n;
}
