// FINISH (SPEC 1.2): clock stopped, the autopilot slows the car down; FINISH! + time + best
// difference for FINISH_TIME, then RESULT (Enter skips).
import { RACE } from '../config/race';
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';

let t = 0;

export const FinishState: State<Game, StateName> = {
  name: 'finish',
  enter(g) {
    t = 0;
    const r = g.result;
    g.hud.showCenter(null);
    g.hud.showFinish(r.timeS, r.deltaS, r.newRecord, r.dnf);
  },
  fixedUpdate(g, dt) {
    g.input.sample(dt);
    g.stepRace(g.finishCruise(), false);
  },
  update(g, realDt) {
    t += realDt;
    if (t >= RACE.FINISH_TIME || g.input.wasPressed('Enter') || g.input.wasPressed('NumpadEnter')) {
      g.fsm.change('result');
    }
  },
  exit(g) {
    g.hud.hideFinish();
  },
};
