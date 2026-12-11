// COURSE_SELECT (SPEC 1.2 / 9.5): course cards over the demo run. ← → choose, Enter / Space start
// (READY), Esc back to TITLE, O settings.
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';

export const CourseSelectState: State<Game, StateName> = {
  name: 'courseSelect',
  enter(g) {
    g.setMenuMode(true);
    g.courseSelect.show(g.courseCards(), g.courseIndex);
  },
  fixedUpdate(g) {
    g.demoStep();
  },
  update(g) {
    const inp = g.input;
    const cs = g.courseSelect;
    if (inp.wasPressed('ArrowLeft') || inp.wasPressed('KeyA')) cs.select(cs.selected - 1);
    if (inp.wasPressed('ArrowRight') || inp.wasPressed('KeyD')) cs.select(cs.selected + 1);
    if (inp.wasPressed('KeyO')) g.openSettings();
    else if (inp.wasPressed('Escape')) g.fsm.change('title');
    else if (inp.wasPressed('Enter') || inp.wasPressed('NumpadEnter') || inp.wasPressed('Space')) g.startCourse(cs.selected);
  },
  exit(g) {
    g.courseSelect.hide();
    g.setMenuMode(false);
  },
};
