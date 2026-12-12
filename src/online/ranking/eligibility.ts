// Which runs may enter the online ranking (SPEC 15.6, rankEligible). Pure.
import type { RunOutcome } from '../../save/SaveStore';

/** Everything that makes a run unranked. URL ones come from rankFlagsFromParams, the rest from the game. */
export interface RankFlags {
  debug: boolean;
  bot: boolean;
  noDamage: boolean;
  trafficOff: boolean;
  seed: boolean;
  /** ?bosozoku=* (forced on / off). */
  bosozoku: boolean;
  /** ?jump= / ?hazard= / ?jumpgap= (debug additions to the course). */
  debugCourse: boolean;
  /** A lil-gui value was changed this session. */
  tuningDirty: boolean;
  /** 接触無効 / コースアウト無効 / 一般車停止 / 暴走族を今すぐ出す / s へテレポート was used this session. */
  debugTools: boolean;
}

export const NO_FLAGS: RankFlags = {
  debug: false,
  bot: false,
  noDamage: false,
  trafficOff: false,
  seed: false,
  bosozoku: false,
  debugCourse: false,
  tuningDirty: false,
  debugTools: false,
};

/** URL flags (?city=0, ?ghost=0, ?touch=, ?mode=, ?course= keep a run ranked). */
export function rankFlagsFromParams(p: URLSearchParams): RankFlags {
  const seed = p.get('seed');
  return {
    ...NO_FLAGS,
    debug: p.get('debug') === '1',
    bot: p.get('bot') === '1',
    noDamage: p.get('nodamage') === '1',
    trafficOff: p.get('traffic') === '0',
    seed: seed !== null && seed.trim() !== '' && Number.isFinite(Number(seed)),
    bosozoku: p.has('bosozoku'),
    debugCourse: p.has('jump') || p.has('hazard') || p.has('jumpgap'),
  };
}

const FLAG_REASON: Array<[keyof RankFlags, string]> = [
  ['debug', '?debug 指定'],
  ['bot', '?bot 指定'],
  ['noDamage', '?nodamage 指定'],
  ['trafficOff', '?traffic=0 指定'],
  ['seed', '?seed 指定'],
  ['bosozoku', '?bosozoku 指定'],
  ['debugCourse', 'デバッグ用のコース追加'],
  ['tuningDirty', 'パラメータ変更あり'],
  ['debugTools', 'デバッグ機能を使用'],
];

export interface RankRun {
  outcome: RunOutcome;
  courseVersion: number;
}

export type Eligibility = { ok: true } | { ok: false; reason: string };

/** goal only, the board's course version, and none of the flags. `reason` is shown on RESULT. */
export function rankEligible(run: RankRun, boardVersion: number, flags: RankFlags): Eligibility {
  if (run.outcome !== 'goal') return { ok: false, reason: 'ゴールしていない' };
  if (run.courseVersion !== boardVersion) return { ok: false, reason: 'コースの版が違う' };
  for (const [k, reason] of FLAG_REASON) if (flags[k]) return { ok: false, reason };
  return { ok: true };
}
