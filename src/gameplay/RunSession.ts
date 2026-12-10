// Per-run statistics (one attempt). Pure TS, reset in place on retry.
import { DRIFT_FINISH_CONFIG, type Rank } from '../config/ranks';
import { DriftFinishTracker, type DriftFinishResult } from './DriftFinish';
import type { JudgeResult } from './ParkingJudge';
import type { ScoreBreakdown } from './Scoring';

export type FailReason = 'TIME UP' | 'COURSE OUT';

export class RunSession {
  elapsed = 0;
  driftTime = 0;
  maxDriftDeg = 0;
  contacts = 0;
  pylons = 0;
  readonly drift = new DriftFinishTracker(DRIFT_FINISH_CONFIG);
  /** Drift finish evaluated at the moment of the stop. */
  finish: DriftFinishResult | null = null;
  failReason: FailReason | null = null;
  judge: JudgeResult | null = null;
  rank: Rank | null = null;
  score: ScoreBreakdown | null = null;

  reset(): void {
    this.elapsed = 0;
    this.driftTime = 0;
    this.maxDriftDeg = 0;
    this.contacts = 0;
    this.pylons = 0;
    this.drift.reset();
    this.finish = null;
    this.failReason = null;
    this.judge = null;
    this.rank = null;
    this.score = null;
  }
}
