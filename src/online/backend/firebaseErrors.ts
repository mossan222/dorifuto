// Firebase error → Result reason (SPEC 15.3). Kept apart from FirebaseBackend so tests need no SDK.
import type { FailReason } from './Backend';

/** PERMISSION_DENIED → denied, network / offline → offline, anything else → error. */
export function mapFirebaseError(e: unknown): FailReason {
  const code = typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code) : '';
  const msg = e instanceof Error ? e.message : String(e);
  const s = `${code} ${msg}`.toLowerCase();
  if (s.includes('permission_denied') || s.includes('permission-denied')) return 'denied';
  if (s.includes('network') || s.includes('offline') || s.includes('unavailable')) return 'offline';
  return 'error';
}
