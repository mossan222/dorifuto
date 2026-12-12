// Backend abstraction of the online layer (SPEC 15.1): FirebaseBackend (production, the only file that
// imports firebase), MemoryBackend (tests / ?online=mock), NullBackend (disabled). Every method resolves
// to a Result — no backend method may reject.

export type FailReason = 'disabled' | 'offline' | 'denied' | 'timeout' | 'error';
export type Result<T> = { ok: true; value: T } | { ok: false; reason: FailReason };

/** Connection state reported by a backend (`.info/connected`). */
export type OnlineStatus = 'online' | 'offline';

/** RTDB server-timestamp placeholder (what `serverTimestamp()` returns); resolved on the server. */
export const SERVER_TIMESTAMP: Readonly<Record<string, string>> = Object.freeze({ '.sv': 'timestamp' });

export interface QueryOpts {
  limitFirst?: number;
  /** Only children whose ordered value is < endBefore. */
  endBefore?: number;
  /** Only children whose ordered value is ≥ startAt. */
  startAt?: number;
  /** The last N (highest ordered values), still in ascending order. */
  limitLast?: number;
}

export interface Backend {
  /** Sign in (anonymous) and open the database. */
  init(): Promise<Result<{ uid: string }>>;
  /** cb gets the current state first (like `.info/connected`), then every change. */
  onStatus(cb: (s: OnlineStatus) => void): () => void;
  /** Date.now() + `.info/serverTimeOffset`. */
  serverNow(): number;
  get<T>(path: string): Promise<Result<T | null>>;
  set(path: string, v: unknown): Promise<Result<void>>;
  /** Keys may be relative paths ('rooms/1234/meta/state'): one atomic multi-path update. */
  update(path: string, v: Record<string, unknown>): Promise<Result<void>>;
  remove(path: string): Promise<Result<void>>;
  transaction<T>(path: string, fn: (cur: T | null) => T | undefined): Promise<Result<{ committed: boolean; value: T | null }>>;
  queryOrdered<T>(path: string, child: string, opt: QueryOpts): Promise<Result<Array<[string, T]>>>;
  subscribe<T>(path: string, cb: (v: T | null) => void): () => void;
  /** Re-arming cancels the previous op on the same path. */
  onDisconnect(path: string, op: 'remove' | { set: unknown }): Promise<Result<void>>;
  /** Cancel the onDisconnect op armed on `path` (no-op when none). */
  cancelDisconnect(path: string): Promise<Result<void>>;
  goOffline(): void;
  goOnline(): void;
}

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail<T = never>(reason: FailReason): Result<T> {
  return { ok: false, reason };
}

/**
 * `p` raced against a timeout (→ 'timeout'); a rejection becomes 'error' (or what `mapError` says).
 * Never rejects.
 */
export function withTimeout<T>(p: Promise<Result<T>>, ms: number, mapError: (e: unknown) => FailReason = () => 'error'): Promise<Result<T>> {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      resolve(fail('timeout'));
    }, ms);
    p.then(
      (r) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(r);
      },
      (e: unknown) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(fail(mapError(e)));
      },
    );
  });
}

/** Path segments ('/v1/lb/a' → ['v1', 'lb', 'a']). */
export function splitPath(path: string): string[] {
  return path.split('/').filter((s) => s !== '');
}
