// READY: countdown 3·2·1·GO (SPEC 1.2). Car frozen at its rolling-start speed; steering preset allowed.
import type { State } from '../core/StateMachine';
import type { Game, StateName } from '../core/Game';

export const COUNT_STEP = 0.45; // s per count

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
    const n = Math.floor(t / COUNT_STEP);
    if (n >= 3) {
      g.hud.showCenter('GO!');
      g.fsm.change('playing');
      return;
    }
    g.hud.showCenter(String(3 - n));
  },
};
