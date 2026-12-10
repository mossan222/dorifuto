// Rank thresholds, drift finish and score coefficients (SPEC 3.6 / 3.7 / 3.9).

export type Rank = 'GOD' | 'S' | 'A' | 'B' | 'C' | 'MISS';

/** Best to worst. */
export const RANK_ORDER: readonly Rank[] = ['GOD', 'S', 'A', 'B', 'C', 'MISS'];

export interface RankThreshold {
  rank: Exclude<Rank, 'MISS'>;
  posMm: number;
  angleDeg: number;
}

export interface RankConfig {
  thresholds: RankThreshold[];
  missInsideRatio: number; // below → MISS
  lineTouchCap: Rank; // 0.9 <= insideRatio < 1
  contactCap: Rank; // any contact
  noDriftCap: Rank; // stopped without a drift finish (SPEC 3.9)
}

export const RANK_CONFIG: RankConfig = {
  thresholds: [
    { rank: 'GOD', posMm: 5, angleDeg: 0.5 },
    { rank: 'S', posMm: 20, angleDeg: 1.5 },
    { rank: 'A', posMm: 50, angleDeg: 3.0 },
    { rank: 'B', posMm: 150, angleDeg: 6.0 },
    { rank: 'C', posMm: 300, angleDeg: 10.0 },
  ],
  missInsideRatio: 0.9,
  lineTouchCap: 'B',
  contactCap: 'S',
  noDriftCap: 'A',
};

/** Drift finish condition (SPEC 3.9). */
export interface DriftFinishConfig {
  windowSec: number; // the drift must have been going within this long before the stop
  minAngleDeg: number; // max slip of that drift
  minDurationSec: number; // continuous drift time
}

export const DRIFT_FINISH_CONFIG: DriftFinishConfig = {
  windowSec: 2.0,
  minAngleDeg: 20,
  minDurationSec: 0.25,
};

export interface ScoreConfig {
  posMax: number;
  posDecayMm: number;
  angMax: number;
  angDecayDeg: number;
  timeMax: number;
  driftPerSec: number; // no drift finish: bonus per second of drift
  driftMax: number; // no drift finish: cap
  finishBase: number; // drift finish: flat bonus
  finishAngleMax: number; // drift finish: + up to this for the drift's max angle …
  finishAngleFrom: number; // deg → 0
  finishAngleTo: number; // deg → finishAngleMax
  finishSpeedMax: number; // drift finish: + up to this for the speed the drift began at …
  finishSpeedFrom: number; // m/s → 0
  finishSpeedTo: number; // m/s → finishSpeedMax
  finishMult: number; // drift finish: multiplier on the whole (pre-GOD-bonus) score
  insidePower: number;
  contactPenalty: number;
  pylonPenalty: number;
  godBonus: number;
}

export const SCORE_CONFIG: ScoreConfig = {
  posMax: 6000,
  posDecayMm: 80,
  angMax: 3000,
  angDecayDeg: 3,
  timeMax: 3000,
  driftPerSec: 250,
  driftMax: 1000,
  finishBase: 1000,
  finishAngleMax: 2000,
  finishAngleFrom: 20,
  finishAngleTo: 70,
  finishSpeedMax: 2000,
  finishSpeedFrom: 8,
  finishSpeedTo: 20,
  finishMult: 1.25,
  insidePower: 4,
  contactPenalty: 500,
  pylonPenalty: 300,
  godBonus: 5000,
};

export const RANK_LABEL: Record<Rank, string> = {
  GOD: 'MILLI-PERFECT!!',
  S: 'PERFECT',
  A: 'GREAT',
  B: 'GOOD',
  C: 'OK',
  MISS: 'MISS',
};

export const RANK_COLOR: Record<Rank, string> = {
  GOD: '#ffd400',
  S: '#ff9a3c',
  A: '#4cd964',
  B: '#5ac8fa',
  C: '#ffffff',
  MISS: '#9a9a9a',
};
