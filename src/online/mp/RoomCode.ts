// Room codes (SPEC 16.3): 4 digits `0000`–`9999` from crypto.getRandomValues (not the game's mulberry32),
// claimed with a transaction that only succeeds on a free slot: no room, a closed one, or an expired one.
// Pure TS.
import { MP } from '../../config/mp';
import type { FailReason, Result } from '../backend/Backend';

/** uint32 source (crypto by default). */
export type RandomU32 = () => number;

export function cryptoU32(): number {
  const a = new Uint32Array(1);
  globalThis.crypto.getRandomValues(a);
  return a[0];
}

/** A zero-padded 4-digit code. */
export function randomRoomCode(rand: RandomU32 = cryptoU32): string {
  return String(rand() % 10000).padStart(4, '0');
}

export function isRoomCode(v: string): boolean {
  return /^[0-9]{4}$/.test(v);
}

/** The fields of /rooms/{code}/meta that decide whether a code can be (re)used. */
export interface ClaimableMeta {
  state?: string;
  expiresAt?: number;
}

/** A code is free when there is no room, or it was closed, or it expired (SPEC 16.3). */
export function roomClaimable(meta: ClaimableMeta | null | undefined, now: number): boolean {
  if (!meta) return true;
  if (meta.state === 'closed') return true;
  return typeof meta.expiresAt === 'number' && meta.expiresAt < now;
}

/**
 * Try codes until `claim` commits one (at most `retries`). `claim` resolves true when the code was free
 * and is now ours, false on a collision; a failure (offline, denied …) stops at once.
 */
export async function claimRoomCode(
  claim: (code: string) => Promise<Result<boolean>>,
  rand: RandomU32 = cryptoU32,
  retries: number = MP.ROOM_CODE_RETRIES,
): Promise<{ ok: true; code: string } | { ok: false; reason: FailReason | 'exhausted' }> {
  for (let i = 0; i < retries; i++) {
    const code = randomRoomCode(rand);
    const r = await claim(code);
    if (!r.ok) return { ok: false, reason: r.reason };
    if (r.value) return { ok: true, code };
  }
  return { ok: false, reason: 'exhausted' };
}
