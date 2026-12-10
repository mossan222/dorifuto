import { describe, expect, it } from 'vitest';
import { DRIFT_FINISH_CONFIG, RANK_CONFIG } from '../src/config/ranks';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import { INPUT_RATES } from '../src/core/Input';
import { DriftFinishTracker, type DriftFinishResult } from '../src/gameplay/DriftFinish';
import { judge, type JudgeResult } from '../src/gameplay/ParkingJudge';
import { rankOf } from '../src/gameplay/Scoring';
import { checkStop } from '../src/gameplay/StopDetector';
import { carSpeed, createCarState, resetCarState, stepCar, type CarState, type DriveInput } from '../src/physics/CarPhysics';
import { collideCar } from '../src/physics/Collision';
import { stage01 } from '../src/stages/stage01';

/** Keys held at time t (the analog values ramp like the real keyboard input). */
interface Keys {
  throttle?: boolean;
  brake?: boolean;
  left?: boolean;
  right?: boolean;
  handbrake?: boolean;
}

interface Outcome {
  committed: boolean;
  car: CarState;
  judge: JudgeResult;
  finish: DriftFinishResult;
  contacts: number;
  time: number;
}

const ramp = (v: number, on: boolean, up: number, down: number) =>
  on ? Math.min(1, v + FIXED_DT / up) : Math.max(0, v - FIXED_DT / down);

/** Mirrors PlayingState.fixedUpdate (physics → collision → drift finish → stop check). */
function play(keys: (t: number, car: CarState) => Keys, maxTime = stage01.timeLimit): Outcome {
  const car = createCarState();
  const st = stage01.start;
  resetCarState(car, st.x, st.z, st.heading, st.speed);
  const colliders = stage01.obstacles.filter((o) => o.kind !== 'pylon');
  const drift = new DriftFinishTracker(DRIFT_FINISH_CONFIG);
  const dims = { length: TUNING.CAR_LENGTH, width: TUNING.CAR_WIDTH };
  const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  let contacts = 0;
  let t = 0;
  while (t < maxTime) {
    const k = keys(t, car);
    inp.throttle = ramp(inp.throttle, !!k.throttle, INPUT_RATES.throttleUp, INPUT_RATES.throttleDown);
    inp.brake = ramp(inp.brake, !!k.brake, INPUT_RATES.brakeUp, INPUT_RATES.brakeDown);
    inp.handbrake = !!k.handbrake;
    const target = (k.right ? 1 : 0) - (k.left ? 1 : 0);
    const rate = target === 0 ? INPUT_RATES.steerReturn : INPUT_RATES.steerToward;
    inp.steer = inp.steer < target ? Math.min(target, inp.steer + rate * FIXED_DT) : Math.max(target, inp.steer - rate * FIXED_DT);

    stepCar(car, inp, FIXED_DT, TUNING);
    if (collideCar(car, colliders, TUNING) > TUNING.CONTACT_SPEED) contacts++;
    t += FIXED_DT;
    drift.update(FIXED_DT, car.drifting, Math.abs((car.slip * 180) / Math.PI), carSpeed(car));
    const j = judge(car, stage01.spot, dims);
    if (checkStop(car, inp, j.insideRatio) === 'committed') {
      return { committed: true, car, judge: j, finish: drift.result(), contacts, time: t };
    }
  }
  return { committed: false, car, judge: judge(car, stage01.spot, dims), finish: drift.result(), contacts, time: t };
}

describe('Stage 1: T字路・横滑り縦列', () => {
  it('the painted line works: coast, Space + → at the dashed line, hold Space → drift finish in the gap', () => {
    const line = stage01.guides!.find((g) => g.kind === 'dashLine')!;
    let tLine = -1;
    const r = play((t, car) => {
      if (tLine < 0 && car.z >= line.z) tLine = t;
      if (tLine < 0) return {};
      return { handbrake: true, right: t - tLine < 0.55 };
    });
    expect(r.committed).toBe(true);
    expect(r.contacts).toBe(0);
    expect(r.finish.ok).toBe(true);
    expect(r.finish.maxDeg).toBeGreaterThan(60);
    expect(r.judge.insideRatio).toBeGreaterThan(RANK_CONFIG.missInsideRatio);
    expect(r.judge.posErrMm).toBeLessThan(600);
    expect(r.judge.angleErrDeg).toBeLessThan(10);
    expect(rankOf(r.judge, r.contacts, r.finish.ok, RANK_CONFIG)).not.toBe('MISS');
    expect(r.time).toBeLessThan(stage01.parTime);
  });

  it('the foot brake shortens the slide (the correction tool when arriving too fast)', () => {
    const line = stage01.guides!.find((g) => g.kind === 'dashLine')!;
    const slide = (brakeFrom: number) => {
      let tLine = -1;
      return play((t, car) => {
        if (tLine < 0 && car.z >= line.z) tLine = t;
        if (tLine < 0) return { throttle: t < 1.0 }; // arrive faster than the guide expects
        return { handbrake: true, right: t - tLine < 0.55, brake: t - tLine > brakeFrom };
      });
    };
    const free = slide(99);
    const braked = slide(0.6);
    expect(free.car.z).toBeGreaterThan(braked.car.z + 1.5);
    expect(braked.car.z).toBeLessThan(free.car.z);
    expect(braked.car.z).toBeGreaterThan(line.z); // and it never reverses
  });

  it('a grip turn into the gap cannot park cleanly (clips a parked car or ends crooked / outside)', () => {
    // Sweep grip lines: crawl at `speed`, full lock (either way) from (x0, turnZ), brake once parallel.
    // None may stop untouched with a ranked (non-MISS) result, even ignoring the no-drift A cap.
    const spotZ = stage01.spot.z;
    const dims = { length: TUNING.CAR_LENGTH, width: TUNING.CAR_WIDTH };
    let clean = 0;
    let runs = 0;
    for (const dir of [1, -1]) {
      for (const speed of [2, 3, 4, 5]) {
        for (let turnZ = spotZ - 9; turnZ <= spotZ - 1; turnZ += 0.5) {
          for (let x0 = -4; x0 <= 4; x0 += 0.5) {
            const car = createCarState();
            resetCarState(car, x0, turnZ - 8, 0, speed);
            const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
            let touched = false;
            let end: JudgeResult | null = null;
            for (let t = 0; t < 10; t += FIXED_DT) {
              const turning = car.z >= turnZ;
              const parallel = Math.abs(Math.abs(car.heading) - Math.PI / 2) < 0.05;
              inp.steer = turning && !parallel ? dir : 0;
              inp.throttle = !turning && carSpeed(car) < speed ? 0.3 : 0;
              inp.brake = parallel ? 1 : 0;
              stepCar(car, inp, FIXED_DT, TUNING);
              if (collideCar(car, stage01.obstacles, TUNING) > 0) touched = true;
              if (turning && carSpeed(car) < 0.05) {
                end = judge(car, stage01.spot, dims);
                break;
              }
            }
            runs++;
            if (end && !touched && rankOf(end, 0, true, RANK_CONFIG) !== 'MISS') clean++;
          }
        }
      }
    }
    expect(runs).toBeGreaterThan(2000);
    expect(clean).toBe(0);
  });
});
