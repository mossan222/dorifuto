// ONLINE_MENU (SPEC 16.2, v1.3): over the title demo. ↑↓ choose, Enter / Space pick, ←→ 公開 ⇄ 非公開
// (部屋を作る), number keys type the room code (Backspace deletes), Esc back to TITLE (during a quick match
// search: cancel it). Registered by the
// online layer (it is part of the online chunk).
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';
import type { MpController } from '../online/mp/MpController';

const DIGIT = /^(?:Digit|Numpad)([0-9])$/;
const DIGIT_CODES = Array.from({ length: 10 }, (_, i) => [`Digit${i}`, `Numpad${i}`]).flat();

export function createOnlineMenuState(ctl: MpController): State<Game, StateName> {
  return {
    name: 'onlineMenu',
    enter(g) {
      g.setMenuMode(true);
      ctl.menu.show();
      ctl.renderMenu();
    },
    fixedUpdate(g) {
      g.demoStep();
    },
    update(g) {
      const inp = g.input;
      if (inp.wasPressed('Escape')) {
        if (ctl.searching) ctl.cancelSearch();
        else if (!ctl.busy) g.fsm.change('title');
        return;
      }
      if (ctl.busy) return;
      for (const code of DIGIT_CODES) if (inp.wasPressed(code)) ctl.digit(DIGIT.exec(code)![1]);
      if (inp.wasPressed('Backspace')) ctl.backspace();
      if (inp.wasPressed('ArrowUp') || inp.wasPressed('KeyW')) ctl.moveSelection(-1);
      if (inp.wasPressed('ArrowDown') || inp.wasPressed('KeyS')) ctl.moveSelection(1);
      if (ctl.selected === 'create' && (inp.wasPressed('ArrowLeft') || inp.wasPressed('ArrowRight') || inp.wasPressed('KeyA') || inp.wasPressed('KeyD'))) {
        ctl.toggleVisibility();
      }
      if (inp.wasPressed('Enter') || inp.wasPressed('NumpadEnter') || inp.wasPressed('Space')) ctl.pick(ctl.selected);
    },
    exit(g) {
      ctl.menu.hide();
      g.setMenuMode(false);
    },
  };
}
