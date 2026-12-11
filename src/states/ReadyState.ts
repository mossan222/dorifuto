// READY: countdown 3·2·1·GO (SPEC 1.2). The car waits on the grid; steering / throttle can be
// pre-set (analog values keep ramping) but nothing moves and the clock does not run.
import { RACE } from '../config/race';
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';

let t = 0;
let shown = 3;

export const ReadyState: State<Game, StateName> = {
  name: 'ready',
  enter(g) {
    t = 0;
    shown = 3;
    g.hud.showCenter('3');
    g.events.emit('countdown', { n: 3 });
  },
  fixedUpdate(g, dt) {
    g.input.sample(dt);
    g.car.steer = g.input.drive.steer;
  },
  update(g, realDt) {
    if (g.pauseRequested()) {
      g.fsm.suspend('paused');
      return;
    }
    t += realDt;
    const n = Math.floor(t / RACE.COUNT_STEP);
    if (n >= 3) {
      g.hud.showCenter('GO!');
      g.events.emit('countdown', { n: 0 });
      g.fsm.change('playing');
      return;
    }
    const left = (3 - n) as 3 | 2 | 1;
    if (left !== shown) {
      shown = left;
      g.events.emit('countdown', { n: left });
    }
    g.hud.showCenter(String(left));
  },
};
