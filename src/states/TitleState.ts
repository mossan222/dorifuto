// TITLE (SPEC 1.2 / 9.5): logo over the autopilot demo run (traffic on). Any key / tap → COURSE_SELECT
// (the first key also resumes the AudioContext, AudioEngine).
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';

export const TitleState: State<Game, StateName> = {
  name: 'title',
  enter(g) {
    g.setMenuMode(true);
    g.titleScreen.show();
  },
  fixedUpdate(g) {
    g.demoStep();
  },
  update(g) {
    // installed app (SPEC 14.7): Esc does nothing on the title
    const go = g.standalone ? g.input.anyPressedExcept('Escape') : g.input.anyPressed();
    if (go) g.fsm.change('courseSelect');
  },
  exit(g) {
    g.titleScreen.hide();
  },
};
