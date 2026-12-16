// PAUSED (SPEC 1.2): overlays READY / PLAYING (StateMachine.suspend) with timeScale 0 and the sound
// muted. Esc / P resume, R retry (global), O settings, Q title.
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';

export const PausedState: State<Game, StateName> = {
  name: 'paused',
  enter(g) {
    g.timeFx.paused = true;
    g.audio?.engine.setMuted(true);
    g.audioFocus?.setPaused(true); // v1.4: suspended while paused (SPEC 7.1)
    g.input.releaseTouch();
    g.pauseMenu.show();
  },
  update(g) {
    const inp = g.input;
    if (inp.wasPressed('KeyX')) g.openPhoto(); // v1.8 photo mode (solo; a room race has no pause)
    else if (inp.wasPressed('KeyO')) g.openSettings();
    else if (inp.wasPressed('Escape') || inp.wasPressed('KeyP')) g.fsm.resume();
    else if (inp.wasPressed('KeyQ')) g.toTitle();
  },
  exit(g) {
    g.timeFx.paused = false;
    g.audioFocus?.setPaused(false);
    g.audio?.engine.setMuted(false);
    g.pauseMenu.hide();
  },
};
