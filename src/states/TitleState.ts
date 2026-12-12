// TITLE (SPEC 1.2 / 9.5): logo over the autopilot demo run (traffic on). Any key / tap → COURSE_SELECT
// (the first key also resumes the AudioContext, AudioEngine). v1.3: N / the ONLINE button → ONLINE_MENU
// (SPEC 16.2) when room races are available.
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
    const online = g.online?.openOnlineMenu;
    if (online && g.input.wasPressed('KeyN')) {
      online();
      return;
    }
    // installed app (SPEC 14.7): Esc does nothing on the title
    const go = g.standalone ? g.input.anyPressedExcept('Escape') : g.input.anyPressed();
    if (go) g.fsm.change('courseSelect');
  },
  exit(g) {
    g.titleScreen.hide();
  },
};
