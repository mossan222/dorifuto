// PLAYING: the timed race (SPEC 1.2 / 1.4). Goal → FINISH, time limit → FINISH (DNF), crash /
// course-out → WRECKED (v1.1), Esc → PAUSED.
import { RACE } from '../config/race';
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';

let goTimer = 0;

export const PlayingState: State<Game, StateName> = {
  name: 'playing',
  enter(g) {
    goTimer = 0;
    g.beginGhostRecording();
  },
  fixedUpdate(g, dt) {
    g.input.sample(dt);
    g.stepRace(g.bot ? g.autoDrive() : g.input.drive, true);
    if (g.sim.run.wrecked) g.wreckRun();
    else if (g.sim.timing.finished) g.finishRun(false);
    else if (g.sim.run.elapsed >= g.course.timeLimit) g.finishRun(true);
  },
  update(g, realDt) {
    if (g.pauseRequested()) {
      g.fsm.suspend('paused');
      return;
    }
    if (goTimer < RACE.COUNT_STEP) {
      goTimer += realDt;
      if (goTimer >= RACE.COUNT_STEP) g.hud.showCenter(null);
    }
  },
};
