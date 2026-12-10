// FAIL: short failure display then RESULT (SPEC 1.2 / 1.5).
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';

export const FAIL_DURATION = 0.8;
let t = 0;

export const FailState: State<Game, StateName> = {
  name: 'fail',
  enter(g) {
    t = 0;
    g.hud.showCenter(g.run.failReason ?? 'FAILED', true);
  },
  update(g, realDt) {
    t += realDt;
    if (t >= FAIL_DURATION) g.fsm.change('result');
  },
  exit(g) {
    g.hud.showCenter(null);
  },
};
