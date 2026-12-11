// RESULT (SPEC 1.2 / 9.4 MVP): result panel while the autopilot keeps cruising.
// R: retry, G: ghost (both handled globally), Enter: next course, Esc: title.
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';

export const ResultState: State<Game, StateName> = {
  name: 'result',
  enter(g) {
    const r = g.result;
    g.resultScreen.show({ courseName: g.course.name, ...r });
  },
  fixedUpdate(g, dt) {
    g.input.sample(dt);
    g.stepRace(g.finishCruise(), false);
  },
  update(g) {
    if (g.input.wasPressed('Enter') || g.input.wasPressed('NumpadEnter')) g.nextCourse();
    else if (g.input.wasPressed('Escape')) g.toTitle();
  },
  exit(g) {
    g.resultScreen.hide();
  },
};
