// Skin unlocks (SPEC_DRIFT_AND_SKINS 3.5). Pure TS: the caller looks the personal bests up (SaveStore,
// current courseVersion) and saves what this returns. Times are compared as integer ms (no float error).
import { SKINS, type SkinDef, type SkinId } from '../config/skins';
import type { GameMode } from './GameMode';

/** Personal best (ms) of a course × mode, null if none. */
export type BestLookup = (courseId: string, mode: GameMode) => number | null;

/** The skin's condition holds for these bests (a skin without a rule is always unlocked). */
export function meetsUnlock(skin: SkinDef, best: BestLookup): boolean {
  const r = skin.unlock;
  if (!r) return true;
  const ms = best(r.courseId, r.mode);
  return ms !== null && Number.isFinite(ms) && Math.round(ms) <= r.maxMs;
}

/** Skins whose condition holds now and that are not in `already` (newly unlocked, in list order). */
export function evaluateSkinUnlocks(best: BestLookup, already: Iterable<SkinId>, skins: readonly SkinDef[] = SKINS): SkinId[] {
  const have = new Set<SkinId>(already);
  return skins.filter((s) => !have.has(s.id) && meetsUnlock(s, best)).map((s) => s.id);
}
