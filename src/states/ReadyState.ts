// READY: countdown 3·2·1·GO (SPEC 1.2). The car waits on the grid; steering / throttle can be
// pre-set (analog values keep ramping) but nothing moves and the clock does not run.
// v1.3 room race (SPEC 16.4): the countdown follows the shared clock so GO lands on startAt for everyone
// (no pause); a late arrival jumps the clock to the race time (the car stays on the grid).
// v1.6 (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 3): the start intro camera follows the same clocks (solo: t, which
// stops while paused; room race: READY → GO on the shared clock, the same picture on every screen).
import { INTRO } from '../config/introCam';
import { RACE } from '../config/race';
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';
import { countdownAt } from '../online/mp/RaceClock';

let t = 0;
let shown: number | null = 3;

function go(g: Game): void {
  g.hud.showCenter('GO!');
  g.events.emit('countdown', { n: 0 });
  g.fsm.change('playing');
}

export const ReadyState: State<Game, StateName> = {
  name: 'ready',
  enter(g) {
    t = 0;
    if (g.mpRace) {
      shown = null;
      g.hud.showCenter(null);
      g.setIntroClock(g.mpRace.raceTime() + INTRO.MP_T);
      g.beginIntro();
      return;
    }
    g.setIntroClock(0);
    g.beginIntro();
    shown = 3;
    g.hud.showCenter('3');
    g.events.emit('countdown', { n: 3 });
  },
  fixedUpdate(g, dt) {
    g.input.sample(dt);
    g.car.steer = g.input.drive.steer;
  },
  update(g, realDt) {
    const mp = g.mpRace;
    if (mp) {
      const tr = mp.raceTime();
      g.setIntroClock(tr + INTRO.MP_T);
      const n = countdownAt(tr, RACE.COUNT_STEP);
      if (n === 0) {
        g.mpLateStart(tr);
        go(g);
        return;
      }
      if (n !== shown) {
        shown = n;
        if (n !== null) g.events.emit('countdown', { n });
      }
      g.hud.showCenter(n === null ? null : String(n));
      return;
    }
    if (g.pauseRequested()) {
      g.fsm.suspend('paused');
      return;
    }
    t += realDt;
    g.setIntroClock(t);
    const n = Math.floor(t / RACE.COUNT_STEP);
    if (n >= 3) {
      go(g);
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
