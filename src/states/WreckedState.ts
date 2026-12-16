// WRECKED (SPEC 1.2 / 11.6, v1.1): the run ended by a crash or a course-out. The clock is stopped and
// nothing is saved; the sim keeps stepping (crash: the slide, course-out: frozen car, traffic runs on).
// After the banner delay CRASH! / COURSE OUT! shows. R (global) / Enter / a tap anywhere retries;
// ?bot=1 retries by itself after BOT_WRECK_RETRY.
// v1.3 room race (SPEC 16.2): no retry — the banner says 観戦中 and Esc leaves the room; a retired run
// (RETIRED) lands here too.
import { DAMAGE } from '../config/damage';
import { RACE } from '../config/race';
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';
import type { DriveInput } from '../physics/CarPhysics';

const IDLE: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
let t = 0;
let shown = false;

export const WreckedState: State<Game, StateName> = {
  name: 'wrecked',
  enter(g) {
    t = 0;
    shown = false;
    g.hud.showCenter(null);
    if (!g.mpRace) g.touchUi.setWrecked(true);
  },
  fixedUpdate(g, dt) {
    g.input.sample(dt);
    g.stepRace(IDLE, false);
  },
  update(g, realDt) {
    t += realDt;
    const kind = g.mpRetired ? 'retired' : g.sim.run.outcome === 'courseOut' ? 'courseOut' : 'crash';
    const delay = kind === 'crash' ? DAMAGE.CRASH_BANNER_DELAY : kind === 'courseOut' ? DAMAGE.COURSE_OUT_BANNER_DELAY : 0;
    const mp = g.mpRace;
    if (!shown && t >= delay) {
      shown = true;
      if (mp) g.hud.showWrecked(kind, '観戦中 — [Esc] 退出');
      else g.hud.showWrecked(kind === 'retired' ? 'crash' : kind, undefined, g.lastReplay !== null);
    }
    if (mp) {
      if (g.input.wasPressed('Escape')) mp.leave();
      return;
    }
    const inp = g.input;
    // v1.8: ▶ リプレイ (Y / the banner button) once the banner is up
    if (shown && inp.wasPressed('KeyY') && g.openLastReplay()) return;
    const tap = g.touchUi.takeWreckTap();
    if (inp.wasPressed('Enter') || inp.wasPressed('NumpadEnter') || tap || (g.bot && t >= RACE.BOT_WRECK_RETRY)) g.retry();
  },
  exit(g) {
    g.hud.showWrecked(null);
    g.touchUi.setWrecked(false);
  },
};
