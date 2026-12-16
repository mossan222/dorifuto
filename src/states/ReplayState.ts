// REPLAY (docs/SPEC_REPLAY_AND_PHOTO.md 2.3): suspended over RESULT / WRECKED / COURSE_SELECT; resume() goes
// back without entering that state again (no second save / ranking send). The work is in ReplayController.
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';

export const ReplayState: State<Game, StateName> = {
  name: 'replay',
  enter(g) {
    g.replay.enter();
  },
  fixedUpdate(g) {
    g.replay.fixedStep();
  },
  update(g, realDt, simDt) {
    g.replay.update(realDt, simDt);
  },
  exit(g) {
    g.replay.exit();
  },
};
