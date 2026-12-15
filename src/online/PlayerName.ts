// Player name (SPEC 15.4): normalization / validation (pure) and saving to /v1/players/{uid} plus the
// own ranking entries (name-only updates are allowed by the rules, SPEC 15.8).
import { NAME } from '../config/online';
import { GAME_MODES } from '../gameplay/GameMode';
import { SERVER_TIMESTAMP, type Result } from './backend/Backend';
import type { OnlineService } from './OnlineService';
import type { OnlineStore } from './OnlineStore';
import { ghostPath } from './ranking/topGhost';

export type NameError = 'empty' | 'long' | 'chars' | 'emoji' | 'ng';
export type NameCheck = { ok: true; name: string } | { ok: false; error: NameError };

export const NAME_ERROR_TEXT: Record<NameError, string> = {
  empty: '名前を入力してください',
  long: `${NAME.NAME_MAX} 文字以内にしてください`,
  chars: '使えない文字が含まれています（< > " \' \\ ・制御文字）',
  emoji: '組み合わせ絵文字は使えません',
  ng: 'その名前は使えません',
};

const FORBIDDEN = /[<>"'\\]/;
// control (Cc) and format (Cf: bidi overrides, zero-width …) characters; ZWJ is reported as 'emoji'
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const ZWJ = '\u200d';

/**
 * NFKC → trim → collapse whitespace runs → 1..NAME_MAX code points; no control characters, newlines,
 * `< > " ' \`, ZWJ emoji sequences or NG words (substring, case-insensitive).
 */
export function normalizeName(raw: string, ng: readonly string[] = NAME.NAME_NG): NameCheck {
  const t = raw.normalize('NFKC').trim();
  if (t.includes(ZWJ)) return { ok: false, error: 'emoji' };
  if (CONTROL.test(t) || FORBIDDEN.test(t)) return { ok: false, error: 'chars' }; // inner newlines / tabs too
  const s = t.replace(/\s+/gu, ' ');
  const n = [...s].length;
  if (n < NAME.NAME_MIN) return { ok: false, error: 'empty' };
  if (n > NAME.NAME_MAX) return { ok: false, error: 'long' };
  const low = s.toLowerCase();
  if (ng.some((w) => w && low.includes(w.normalize('NFKC').toLowerCase()))) return { ok: false, error: 'ng' };
  return { ok: true, name: s };
}

/** `DRIVER-0421` (rand ∈ [0, 1)). */
export function defaultName(rand: () => number = Math.random): string {
  const n = Math.min(9999, Math.floor(rand() * 10000));
  return NAME.NAME_DEFAULT_PREFIX + String(n).padStart(4, '0');
}

/** ms until the name may change again (0 = now). The first name has no cooldown. */
export function nameCooldownLeft(hasName: boolean, changedAt: number, now: number): number {
  if (!hasName) return 0;
  return Math.max(0, changedAt + NAME.NAME_CHANGE_COOLDOWN - now);
}

/**
 * Save the name locally and online: /v1/players/{uid}, then the name of every own ranking entry the
 * store knows of (onlineBest). The local name is kept even when offline (sent with the next record).
 */
export async function saveName(
  online: OnlineService,
  store: OnlineStore,
  name: string,
  boards: readonly string[],
  now: number = Date.now(),
): Promise<Result<void>> {
  const hadName = store.get().name !== null;
  store.mutate((d) => {
    d.name = name;
    d.namePrompted = true;
    if (hadName) d.nameChangedAt = now;
  });
  const r = await online.run((b) => b.set(`/v1/players/${online.uid}`, { name, updatedAt: SERVER_TIMESTAMP }));
  if (!r.ok) return r;
  const best = store.get().onlineBest;
  for (const board of boards) {
    for (const mode of GAME_MODES) {
      if (best[board]?.[mode] === undefined) continue;
      // name-only update: timeMs / at unchanged (allowed by the rules); failures are not fatal
      await online.run((b) => b.update(`/v1/lb/${board}/${mode}/${online.uid}`, { name }));
      // the own #1 ghost carries the name too (SPEC 15.11): rename it so it never keeps an older name
      const owner = await online.run((b) => b.get<string>(`${ghostPath(board, mode)}/uid`));
      if (owner.ok && owner.value === online.uid) {
        await online.run((b) => b.update(ghostPath(board, mode), { name, at: SERVER_TIMESTAMP }));
      }
    }
  }
  return r;
}
