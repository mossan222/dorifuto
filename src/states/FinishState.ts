// FINISH (SPEC 1.2): clock stopped, the autopilot slows the car down; FINISH! + time + best
// difference for FINISH_TIME, then RESULT (Enter skips).
// v1.3 room race (SPEC 16.2): no RESULT — after FINISH_TIME the player spectates (観戦中) until the room
// race ends (the online layer moves on); Esc leaves the room.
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
    const prev = t;
    t += realDt;
    const mp = g.mpRace;
    if (mp) {
      if (prev < RACE.FINISH_TIME && t >= RACE.FINISH_TIME) {
        g.hud.hideFinish();
        g.hud.setNote('観戦中 — 全員のゴールを待っています　[Esc] 退出');
      }
      if (g.input.wasPressed('Escape')) mp.leave();
      return;
    }
    if (t >= RACE.FINISH_TIME || g.input.wasPressed('Enter') || g.input.wasPressed('NumpadEnter')) {
      g.fsm.change('result');
    }
  },
  exit(g) {
    g.hud.hideFinish();
    g.hud.setNote(null);
  },
};
