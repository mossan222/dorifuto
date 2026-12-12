// LOBBY (SPEC 16.2, v1.3): the room over the demo of its course. Host: ←→ course, M mode, B bosozoku,
// V 公開 ⇄ 非公開, Enter START. Everyone: Space READY, Esc leave. The round starts when the room goes to
// countdown (MpController.lobbyTick → READY). Registered by the online layer.
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';
import type { MpController } from '../online/mp/MpController';

export function createLobbyState(ctl: MpController): State<Game, StateName> {
  return {
    name: 'lobby',
    enter(g) {
      g.setMenuMode(true);
      const room = ctl.room;
      const idx = room ? ctl.courseIndex(room.meta.course) : -1;
      g.showCourse(idx >= 0 ? idx : g.courseIndex, true); // the demo from the start of the room's course
      ctl.lobby.show();
      ctl.renderLobby();
    },
    fixedUpdate(g) {
      g.demoStep();
    },
    update(g) {
      const inp = g.input;
      if (inp.wasPressed('Escape')) {
        void ctl.leave();
        return;
      }
      if (inp.wasPressed('Space')) ctl.toggleReady();
      if (inp.wasPressed('Enter') || inp.wasPressed('NumpadEnter')) void ctl.start();
      if (inp.wasPressed('ArrowLeft') || inp.wasPressed('KeyA')) ctl.changeCourse(-1);
      if (inp.wasPressed('ArrowRight') || inp.wasPressed('KeyD')) ctl.changeCourse(1);
      if (inp.wasPressed('KeyM')) ctl.changeMode();
      if (inp.wasPressed('KeyB')) ctl.changeBosozoku();
      if (inp.wasPressed('KeyV')) ctl.changeVisibility();
      ctl.lobbyTick();
    },
    exit(g) {
      ctl.lobby.hide();
      g.setMenuMode(false);
    },
  };
}
