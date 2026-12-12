// Client-side check of a run before it is sent (SPEC 15.6, validateRun). Pure. A failure means a bug,
// not a cheat: the run is not sent (debug log only).
import { RANK } from '../../config/online';
import type { BoardConfig } from './boardKey';

export type Validation = { ok: true } | { ok: false; reason: 'range' | 'splits' | 'sector' };

/**
 * minMs ≤ timeMs ≤ maxMs (integer), splits strictly increasing with the last = timeMs (one per sector),
 * each sector time ≥ sector distance / RANK_MAX_AVG_SPEED.
 */
export function validateRun(
  run: { timeMs: number; splitsMs: readonly number[] },
  board: Pick<BoardConfig, 'minMs' | 'maxMs'>,
  sectorsM: readonly number[],
): Validation {
  const t = run.timeMs;
  if (!Number.isInteger(t) || t < board.minMs || t > board.maxMs) return { ok: false, reason: 'range' };
  const sp = run.splitsMs;
  if (sp.length !== sectorsM.length || sp.length === 0 || sp[sp.length - 1] !== t) return { ok: false, reason: 'splits' };
  let prev = 0;
  for (let i = 0; i < sp.length; i++) {
    if (!Number.isInteger(sp[i]) || sp[i] <= prev) return { ok: false, reason: 'splits' };
    const minSector = Math.floor((sectorsM[i] / RANK.RANK_MAX_AVG_SPEED) * 1000);
    if (sp[i] - prev < minSector) return { ok: false, reason: 'sector' };
    prev = sp[i];
  }
  return { ok: true };
}
