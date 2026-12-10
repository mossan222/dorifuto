// PLAYING: physics, timer, stop detection, fail checks (SPEC 1.2 / 1.4 / 1.5).
import { TUNING } from '../config/tuning';
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';
import { checkStop, snapStop } from '../gameplay/StopDetector';
import { carSpeed, stepCar } from '../physics/CarPhysics';
import { COUNT_STEP } from './ReadyState';

let goTimer = 0;
let hint = false;

export const PlayingState: State<Game, StateName> = {
  name: 'playing',
  enter() {
    goTimer = 0;
    hint = false;
  },
  fixedUpdate(g, dt) {
    g.input.sample(dt);
    const inp = g.input.drive;
    const car = g.car;
    stepCar(car, inp, dt, TUNING);

    const run = g.run;
    run.elapsed += dt;
    if (car.drifting) run.driftTime += dt;
    const slipDeg = Math.abs((car.slip * 180) / Math.PI);
    if (car.drifting && slipDeg > run.maxDriftDeg) run.maxDriftDeg = slipDeg;

    const live = g.updateLiveJudge();
    const stop = checkStop(car, inp, live.insideRatio);
    hint = stop === 'outside';
    if (stop === 'committed') {
      snapStop(car);
      run.judge = g.updateLiveJudge();
      g.fsm.change('judge');
      return;
    }

    const b = g.stage.bounds;
    if (car.x < b.minX || car.x > b.maxX || car.z < b.minZ || car.z > b.maxZ) {
      run.failReason = 'COURSE OUT';
      g.fsm.change('fail');
      return;
    }
    if (run.elapsed >= g.stage.timeLimit) {
      run.elapsed = g.stage.timeLimit;
      run.failReason = 'TIME UP';
      g.fsm.change('fail');
    }
  },
  update(g, realDt) {
    if (goTimer < COUNT_STEP) {
      goTimer += realDt;
      if (goTimer >= COUNT_STEP) g.hud.showCenter(null);
    }
    const car = g.car;
    g.hud.setTimer(g.run.elapsed, g.stage.timeLimit);
    g.hud.setSpeed(carSpeed(car));
    g.hud.setDrift((car.slip * 180) / Math.PI, car.drifting, g.run.driftTime);
    g.hud.showHint(hint);
  },
  exit(g) {
    g.hud.showHint(false);
    g.hud.setTimer(g.run.elapsed, g.stage.timeLimit);
    g.hud.setSpeed(carSpeed(g.car));
  },
};
