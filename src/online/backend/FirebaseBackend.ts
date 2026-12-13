// Production backend (SPEC 15.1): Firebase anonymous Auth + Realtime Database. The only file that imports
// firebase; it is itself loaded with a dynamic import (online/setup.ts), so the SDK is a separate chunk
// that a build without the env never downloads. Every method resolves to a Result (no rejections).
import { initializeApp, type FirebaseApp } from 'firebase/app';
import { browserLocalPersistence, indexedDBLocalPersistence, initializeAuth, signInAnonymously } from 'firebase/auth';
import {
  endBefore,
  get,
  getDatabase,
  goOffline,
  goOnline,
  limitToFirst,
  limitToLast,
  onDisconnect,
  onValue,
  orderByChild,
  query,
  ref,
  remove,
  runTransaction,
  set,
  startAt,
  update,
  type Database,
  type OnDisconnect,
  type QueryConstraint,
} from 'firebase/database';
import type { FirebaseEnv } from '../env';
import { fail, ok, type Backend, type OnlineStatus, type QueryOpts, type Result } from './Backend';
import { mapFirebaseError } from './firebaseErrors';

export class FirebaseBackend implements Backend {
  private app: FirebaseApp | null = null;
  private db: Database | null = null;
  private initP: Promise<Result<{ uid: string }>> | null = null;
  private connected = false;
  private offset = 0;
  private readonly statusCbs = new Set<(s: OnlineStatus) => void>();
  private readonly disconnects = new Map<string, OnDisconnect>();

  constructor(private readonly cfg: FirebaseEnv) {}

  init(): Promise<Result<{ uid: string }>> {
    this.initP ??= this.doInit().catch((e: unknown) => {
      this.initP = null; // allow a retry
      return fail<{ uid: string }>(mapFirebaseError(e));
    });
    return this.initP;
  }

  private async doInit(): Promise<Result<{ uid: string }>> {
    const c = this.cfg;
    this.app ??= initializeApp({ apiKey: c.apiKey, authDomain: c.authDomain, databaseURL: c.databaseURL, projectId: c.projectId, appId: c.appId });
    // App Check (SPEC 15.8): not used in the first release. When needed, initialize it here only if
    // c.appCheckSiteKey is set (initializeAppCheck(app, { provider: new ReCaptchaV3Provider(key) })),
    // before any database access, and enforce it on the RTDB side.
    await new Promise((r) => setTimeout(r, 0)); // spread the SDK set-up over frames
    const auth = initializeAuthOnce(this.app);
    const cred = await signInAnonymously(auth);
    const db = getDatabase(this.app);
    this.db = db;
    onValue(ref(db, '.info/serverTimeOffset'), (s) => {
      const v: unknown = s.val();
      this.offset = typeof v === 'number' ? v : 0;
    });
    onValue(ref(db, '.info/connected'), (s) => {
      this.connected = s.val() === true;
      const st: OnlineStatus = this.connected ? 'online' : 'offline';
      for (const cb of [...this.statusCbs]) cb(st);
    });
    return ok({ uid: cred.user.uid });
  }

  onStatus(cb: (s: OnlineStatus) => void): () => void {
    this.statusCbs.add(cb);
    const cur: OnlineStatus = this.connected ? 'online' : 'offline';
    queueMicrotask(() => {
      if (this.statusCbs.has(cb)) cb(cur);
    });
    return () => this.statusCbs.delete(cb);
  }

  serverNow(): number {
    return Date.now() + this.offset;
  }

  /** Runs `fn` when connected (writes would otherwise wait in the SDK's own queue). */
  private async op<T>(fn: (db: Database) => Promise<T>): Promise<Result<T>> {
    const db = this.db;
    if (!db) return fail('error');
    if (!this.connected) return fail('offline');
    try {
      return ok(await fn(db));
    } catch (e) {
      return fail(mapFirebaseError(e));
    }
  }

  get<T>(path: string): Promise<Result<T | null>> {
    return this.op(async (db) => {
      const s = await get(ref(db, path));
      return (s.exists() ? (s.val() as T) : null) as T | null;
    });
  }

  set(path: string, v: unknown): Promise<Result<void>> {
    return this.op((db) => set(ref(db, path), v));
  }

  update(path: string, v: Record<string, unknown>): Promise<Result<void>> {
    return this.op((db) => update(ref(db, path), v));
  }

  remove(path: string): Promise<Result<void>> {
    return this.op((db) => remove(ref(db, path)));
  }

  transaction<T>(path: string, fn: (cur: T | null) => T | undefined): Promise<Result<{ committed: boolean; value: T | null }>> {
    return this.op(async (db) => {
      const r = await runTransaction(ref(db, path), (cur: T | null) => fn(cur ?? null), { applyLocally: false });
      return { committed: r.committed, value: (r.snapshot.val() as T | null) ?? null };
    });
  }

  queryOrdered<T>(path: string, child: string, opt: QueryOpts): Promise<Result<Array<[string, T]>>> {
    return this.op(async (db) => {
      const cons: QueryConstraint[] = [orderByChild(child)];
      if (opt.startAt !== undefined) cons.push(startAt(opt.startAt));
      if (opt.endBefore !== undefined) cons.push(endBefore(opt.endBefore));
      if (opt.limitFirst !== undefined) cons.push(limitToFirst(opt.limitFirst));
      if (opt.limitLast !== undefined) cons.push(limitToLast(opt.limitLast));
      const s = await get(query(ref(db, path), ...cons));
      const rows: Array<[string, T]> = [];
      s.forEach((c) => {
        rows.push([c.key ?? '', c.val() as T]);
      });
      return rows;
    });
  }

  subscribe<T>(path: string, cb: (v: T | null) => void): () => void {
    const db = this.db;
    if (!db) return () => {};
    try {
      return onValue(
        ref(db, path),
        (s) => cb(s.exists() ? (s.val() as T) : null),
        () => cb(null), // cancelled (rules)
      );
    } catch {
      return () => {};
    }
  }

  onDisconnect(path: string, op: 'remove' | { set: unknown }): Promise<Result<void>> {
    return this.op(async (db) => {
      const prev = this.disconnects.get(path);
      if (prev) await prev.cancel();
      const od = onDisconnect(ref(db, path));
      this.disconnects.set(path, od);
      if (op === 'remove') await od.remove();
      else await od.set(op.set);
    });
  }

  cancelDisconnect(path: string): Promise<Result<void>> {
    const prev = this.disconnects.get(path);
    if (!prev) return Promise.resolve(ok(undefined));
    this.disconnects.delete(path);
    return this.op(async () => {
      await prev.cancel();
    });
  }

  goOffline(): void {
    if (this.db) goOffline(this.db);
  }

  goOnline(): void {
    if (this.db) goOnline(this.db);
  }
}

let authApp: FirebaseApp | null = null;
let authInst: ReturnType<typeof initializeAuth> | null = null;

/** initializeAuth may run once per app (a retry after a failed sign-in reuses it). */
function initializeAuthOnce(app: FirebaseApp): ReturnType<typeof initializeAuth> {
  if (authApp !== app || !authInst) {
    authInst = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
    authApp = app;
  }
  return authInst;
}
