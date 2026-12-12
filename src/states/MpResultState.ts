// MP_RESULT (SPEC 16.2 / 16.9, v1.3): the room race result over the scene (the own car cruises on / lies
// still). Enter: 再戦 (READY for the rematch; the host starts at once when everyone is), L: back to the lobby
// (host), Esc: leave. The room moves everyone on (MpController.resultTick: a new round → READY, the lobby →
// LOBBY). Registered by the online layer.
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';
import type { MpController } from '../online/mp/MpController';
import type { DriveInput } from '../physics/CarPhysics';

const IDLE: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };

export function createMpResultState(ctl: MpController): State<Game, StateName> {
  return {
    name: 'mpResult',
    enter() {
      ctl.showResult();
    },
    fixedUpdate(g, dt) {
      g.input.sample(dt);
      const o = g.sim.run.outcome;
      g.stepRace(o === 'goal' || o === 'dnf' ? g.finishCruise() : IDLE, false);
    },
    update(g) {
      const inp = g.input;
      if (inp.wasPressed('Escape')) {
        void ctl.leave();
        return;
      }
      if (inp.wasPressed('Enter') || inp.wasPressed('NumpadEnter')) ctl.rematch();
      if (inp.wasPressed('KeyL')) ctl.backToLobby();
      ctl.resultTick();
    },
    exit() {
      ctl.result.hide();
    },
  };
}
