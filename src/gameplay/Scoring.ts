// Rank and score calculation (SPEC 3.6 / 3.7). Pure TS.
import { RANK_ORDER, type Rank, type RankConfig, type ScoreConfig } from '../config/ranks';
import type { JudgeResult } from './ParkingJudge';

export interface RunStats {
  time: number; // s
  driftTime: number; // s
  contacts: number;
  pylons: number;
}

export interface StageTiming {
  timeLimit: number;
  parTime: number;
}

export interface ScoreBreakdown {
  posScore: number;
  angScore: number;
  timeScore: number;
  driftBonus: number;
  insideFactor: number;
  godBonus: number;
  penalty: number;
  total: number;
}

function worse(a: Rank, b: Rank): Rank {
  return RANK_ORDER.indexOf(a) >= RANK_ORDER.indexOf(b) ? a : b;
}

function rankFor(value: number, key: 'posMm' | 'angleDeg', cfg: RankConfig): Rank {
  for (const t of cfg.thresholds) {
    if (value <= t[key]) return t.rank;
  }
  return 'MISS';
}

export function rankOf(j: JudgeResult, contacts: number, cfg: RankConfig): Rank {
  if (j.insideRatio < cfg.missInsideRatio) return 'MISS';
  let r = worse(rankFor(j.posErrMm, 'posMm', cfg), rankFor(j.angleErrDeg, 'angleDeg', cfg));
  if (j.lineTouch) r = worse(r, cfg.lineTouchCap);
  if (contacts > 0) r = worse(r, cfg.contactCap);
  return r;
}

const ZERO: ScoreBreakdown = {
  posScore: 0,
  angScore: 0,
  timeScore: 0,
  driftBonus: 0,
  insideFactor: 0,
  godBonus: 0,
  penalty: 0,
  total: 0,
};

export function scoreOf(
  j: JudgeResult,
  rank: Rank,
  run: RunStats,
  stage: StageTiming,
  cfg: ScoreConfig,
): ScoreBreakdown {
  if (rank === 'MISS') return { ...ZERO };
  const posScore = Math.round(cfg.posMax * Math.exp(-j.posErrMm / cfg.posDecayMm));
  const angScore = Math.round(cfg.angMax * Math.exp(-j.angleErrDeg / cfg.angDecayDeg));
  const span = Math.max(1e-6, stage.timeLimit - stage.parTime);
  const tRatio = Math.min(1, Math.max(0, (stage.timeLimit - run.time) / span));
  const timeScore = Math.round(cfg.timeMax * tRatio);
  const driftBonus = Math.round(Math.min(cfg.driftMax, run.driftTime * cfg.driftPerSec));
  const insideFactor = j.insideRatio >= 1 - 1e-4 ? 1 : Math.pow(j.insideRatio, cfg.insidePower);
  const godBonus = rank === 'GOD' ? cfg.godBonus : 0;
  const penalty = run.contacts * cfg.contactPenalty + run.pylons * cfg.pylonPenalty;
  const total = Math.max(
    0,
    Math.round((posScore + angScore + timeScore + driftBonus) * insideFactor) + godBonus - penalty,
  );
  return { posScore, angScore, timeScore, driftBonus, insideFactor, godBonus, penalty, total };
}

export function failScore(): ScoreBreakdown {
  return { ...ZERO };
}
