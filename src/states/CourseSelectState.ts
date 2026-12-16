// COURSE_SELECT (SPEC 1.2 / 9.5): course cards over the demo run. ← → choose, ↑ ↓ / M switch the game
// mode (SPEC 12), Enter / Space start (READY), Esc back to TITLE, O settings, L online ranking (SPEC 15.7),
// C garage (v1.5 skins), T weather (v1.7, docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.6).
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';
import { otherMode } from '../gameplay/GameMode';

export const CourseSelectState: State<Game, StateName> = {
  name: 'courseSelect',
  enter(g) {
    g.setMenuMode(true);
    g.courseSelect.show(g.courseCards(), g.courseIndex, g.mode);
  },
  fixedUpdate(g) {
    g.demoStep();
  },
  update(g) {
    const inp = g.input;
    const cs = g.courseSelect;
    if (inp.wasPressed('ArrowLeft') || inp.wasPressed('KeyA')) cs.select(cs.selected - 1);
    if (inp.wasPressed('ArrowRight') || inp.wasPressed('KeyD')) cs.select(cs.selected + 1);
    if (inp.wasPressed('ArrowUp') || inp.wasPressed('ArrowDown') || inp.wasPressed('KeyW') || inp.wasPressed('KeyS') || inp.wasPressed('KeyM')) {
      g.setMode(otherMode(g.mode));
    }
    if (inp.wasPressed('KeyT')) g.cycleWeather();
    if (inp.wasPressed('KeyO')) g.openSettings();
    else if (inp.wasPressed('KeyC')) g.openGarage();
    else if (g.online && inp.wasPressed('KeyL')) g.online.openRanking(cs.selected, g.mode);
    else if (inp.wasPressed('KeyY')) g.openPbReplay(cs.selected); // v1.8 PB replay of the selected card
    else if (inp.wasPressed('Escape')) g.fsm.change('title');
    else if (inp.wasPressed('Enter') || inp.wasPressed('NumpadEnter') || inp.wasPressed('Space')) g.startCourse(cs.selected);
  },
  exit(g) {
    g.courseSelect.hide();
    g.setMenuMode(false);
  },
};
