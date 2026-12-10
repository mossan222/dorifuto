// RESULT: show result panel. R (handled globally) = retry, Enter = next stage.
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';

export const ResultState: State<Game, StateName> = {
  name: 'result',
  enter(g) {
    g.result.show(g.run, g.stage);
  },
  update(g) {
    if (g.input.wasPressed('Enter') || g.input.wasPressed('NumpadEnter')) g.nextStage();
  },
  exit(g) {
    g.result.hide();
  },
};
