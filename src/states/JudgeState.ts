// JUDGING: zero-duration rank/score computation (SPEC 1.2).
// Phase 3 branches here into HITSTOP (GOD / S) or SHOWCASE. Without a drift finish the rank is capped
// at A (SPEC 3.9), so GOD / S effects never trigger for a plain stop.
import { RANK_CONFIG, SCORE_CONFIG } from '../config/ranks';
import type { Game, StateName } from '../core/Game';
import type { State } from '../core/StateMachine';
import { rankOf, scoreOf } from '../gameplay/Scoring';

export const JudgeState: State<Game, StateName> = {
  name: 'judge',
  enter(g) {
    const run = g.run;
    const j = run.judge ?? g.updateLiveJudge();
    const finish = run.finish ?? run.drift.result();
    run.judge = j;
    run.finish = finish;
    run.rank = rankOf(j, run.contacts, finish.ok, RANK_CONFIG);
    run.score = scoreOf(
      j,
      run.rank,
      { time: run.elapsed, driftTime: run.driftTime, contacts: run.contacts, pylons: run.pylons, finish },
      g.stage,
      SCORE_CONFIG,
    );
    g.fsm.change('result');
  },
};
