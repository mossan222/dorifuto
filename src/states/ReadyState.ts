// READY: countdown 3·2·1·GO (SPEC 1.2). The car waits on the grid; steering / throttle can be
// pre-set (analog values keep ramping) but nothing moves and the clock does not run.
import { RACE } from '../config/race';
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';

let t = 0;

export const ReadyState: State<Game, StateName> = {
  name: 'ready',
  enter(g) {
    t = 0;
    g.hud.showCenter('3');
  },
  fixedUpdate(g, dt) {
    g.input.sample(dt);
    g.car.steer = g.input.drive.steer;
  },
  update(g, realDt) {
    t += realDt;
    const n = Math.floor(t / RACE.COUNT_STEP);
    if (n >= 3) {
      g.hud.showCenter('GO!');
      g.fsm.change('playing');
      return;
    }
    g.hud.showCenter(String(3 - n));
  },
};
