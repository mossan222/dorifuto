// PLAYING: free run — physics, static obstacle collisions and elapsed time (SPEC 1.2 / 1.4).
import { TUNING } from '../config/tuning';
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';
import { carSpeed, stepCar } from '../physics/CarPhysics';
import { collideCar } from '../physics/Collision';
import { COUNT_STEP } from './ReadyState';

let goTimer = 0;

export const PlayingState: State<Game, StateName> = {
  name: 'playing',
  enter() {
    goTimer = 0;
  },
  fixedUpdate(g, dt) {
    g.input.sample(dt);
    const car = g.car;
    stepCar(car, g.input.drive, dt, TUNING);

    const run = g.run;
    if (collideCar(car, g.colliders, TUNING) > TUNING.CONTACT_SPEED) run.contacts++;

    run.elapsed += dt;
    if (car.drifting) run.driftTime += dt;
  },
  update(g, realDt) {
    if (goTimer < COUNT_STEP) {
      goTimer += realDt;
      if (goTimer >= COUNT_STEP) g.hud.showCenter(null);
    }
    const car = g.car;
    g.hud.setTimer(g.run.elapsed);
    g.hud.setSpeed(carSpeed(car));
    g.hud.setDrift((car.slip * 180) / Math.PI, car.drifting, g.run.driftTime);
  },
};
