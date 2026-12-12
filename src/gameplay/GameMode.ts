// Game modes (SPEC 12). Pure TS.
//   timeattack: no HP — traffic / truck / bosozoku contacts only slow and push the car (no damage, no CRASH!)
//   survival:   HP rules of SPEC 11.1
// Course-out is active in both. Records (PB, splits, sectors, ghost, medal, plays) are kept per course × mode.
import { MODE } from '../config/mode';

export type GameMode = 'timeattack' | 'survival';

export const GAME_MODES: readonly GameMode[] = ['timeattack', 'survival'];

export const DEFAULT_MODE: GameMode = MODE.DEFAULT;

export function isGameMode(v: unknown): v is GameMode {
  return v === 'timeattack' || v === 'survival';
}

/** `?mode=` value → mode (case-insensitive); null for missing / unknown. */
export function parseGameMode(raw: string | null | undefined): GameMode | null {
  if (raw == null) return null;
  const v = raw.trim().toLowerCase();
  return isGameMode(v) ? v : null;
}

/** HP / damage / crash rules apply in this mode. */
export function modeHasDamage(mode: GameMode): boolean {
  return mode === 'survival';
}

/** The other mode (course select toggle). */
export function otherMode(mode: GameMode): GameMode {
  return mode === 'survival' ? 'timeattack' : 'survival';
}

export function modeLabel(mode: GameMode): string {
  return MODE.LABEL[mode];
}
