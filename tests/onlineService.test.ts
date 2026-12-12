import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ONLINE, RANK } from '../src/config/online';
import { ok, type Backend } from '../src/online/backend/Backend';
import { MemoryBackend } from '../src/online/backend/MemoryBackend';
import { NullBackend } from '../src/online/backend/NullBackend';
import { mapFirebaseError } from '../src/online/backend/firebaseErrors';
import { onlineMode, readFirebaseEnv } from '../src/online/env';
import { OnlineService, type ServiceStatus } from '../src/online/OnlineService';

const FULL = {
  VITE_FIREBASE_API_KEY: 'k',
  VITE_FIREBASE_AUTH_DOMAIN: 'x.firebaseapp.com',
  VITE_FIREBASE_DATABASE_URL: 'https://x-default-rtdb.asia-southeast1.firebasedatabase.app',
  VITE_FIREBASE_PROJECT_ID: 'x',
  VITE_FIREBASE_APP_ID: '1:2:web:3',
};

describe('online env (SPEC 15.2)', () => {
  const q = (s = '') => new URLSearchParams(s);

  it('a missing / empty VITE_FIREBASE_* disables online', () => {
    expect(readFirebaseEnv({})).toBeNull();
    for (const k of Object.keys(FULL)) {
      expect(readFirebaseEnv({ ...FULL, [k]: '' }), k).toBeNull();
      expect(onlineMode({ ...FULL, [k]: undefined }, q()), k).toBe('off');
    }
    expect(readFirebaseEnv(FULL)).toMatchObject({ apiKey: 'k', projectId: 'x' });
    expect(readFirebaseEnv(FULL)?.appCheckSiteKey).toBeUndefined();
  });

  it('?online=0 / VITE_ONLINE=0 → off, ?online=mock → mock, complete env → firebase', () => {
    expect(onlineMode(FULL, q())).toBe('firebase');
    expect(onlineMode(FULL, q('online=0'))).toBe('off');
    expect(onlineMode({ ...FULL, VITE_ONLINE: '0' }, q())).toBe('off');
    expect(onlineMode({}, q('online=mock'))).toBe('mock');
    expect(onlineMode({ VITE_ONLINE: '0' }, q('online=mock'))).toBe('mock');
  });

  it('Vitest has no Firebase env: off (the existing tests run without online)', () => {
    expect(onlineMode(import.meta.env, q())).toBe('off');
  });
});

describe('OnlineService (SPEC 15.3)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const track = (s: OnlineService): ServiceStatus[] => {
    const seen: ServiceStatus[] = [];
    s.onStatus((x) => seen.push(x));
    return seen;
  };

  it('disabled: no backend, every operation → disabled', async () => {
    const s = new OnlineService({ load: null });
    expect(s.status).toBe('disabled');
    expect(s.enabled).toBe(false);
    expect(await s.connect()).toBe(false);
    expect(await s.run((b) => b.get('/x'))).toEqual({ ok: false, reason: 'disabled' });
    expect(s.status).toBe('disabled');
  });

  it('NullBackend answers disabled', async () => {
    const n = new NullBackend();
    expect(await n.init()).toEqual({ ok: false, reason: 'disabled' });
    expect(await n.set('/a', 1)).toEqual({ ok: false, reason: 'disabled' });
  });

  it('connects with MemoryBackend: idle → connecting → online, uid', async () => {
    const b = new MemoryBackend({ uid: 'u1' });
    const s = new OnlineService({ load: async () => b });
    const seen = track(s);
    expect(s.status).toBe('idle');
    const p = s.connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(await p).toBe(true);
    expect(seen).toEqual(['connecting', 'online']);
    expect(s.uid).toBe('u1');
    await b.set('/v1/a', 5);
    expect(await s.run((x) => x.get<number>('/v1/a'))).toEqual({ ok: true, value: 5 });
  });

  it('.info/connected not true within ONLINE_CONNECT_TIMEOUT → offline; online later by itself', async () => {
    const b = new MemoryBackend({ connected: false });
    const s = new OnlineService({ load: async () => b });
    const p = s.connect();
    await vi.advanceTimersByTimeAsync(ONLINE.ONLINE_CONNECT_TIMEOUT - 1);
    expect(s.status).toBe('connecting');
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toBe(false);
    expect(s.status).toBe('offline');
    // signed in already: no 8 s wait per operation while the SDK reconnects
    expect(await s.run((x) => x.get('/a'))).toEqual({ ok: false, reason: 'offline' });
    b.setConnected(true);
    expect(s.status).toBe('online');
  });

  it('a sign-in that never answers times out → offline', async () => {
    const b = new MemoryBackend({ initFail: ['hang'] });
    const s = new OnlineService({ load: async () => b });
    const p = s.connect();
    await vi.advanceTimersByTimeAsync(ONLINE.ONLINE_CONNECT_TIMEOUT);
    expect(await p).toBe(false);
    expect(s.status).toBe('offline');
    const p2 = s.connect(); // next operation retries
    await vi.advanceTimersByTimeAsync(0);
    expect(await p2).toBe(true);
  });

  it('sign-in failure → error, retried after 5 s → 30 s → 120 s → 120 s', async () => {
    const b = new MemoryBackend({ initFail: ['error', 'error', 'error', 'error'] });
    const s = new OnlineService({ load: async () => b });
    await s.connect();
    expect(s.status).toBe('error');
    expect(b.calls.init).toBe(1);
    expect(await s.connect()).toBe(false); // backing off: no extra attempt
    expect(b.calls.init).toBe(1);
    const steps = [...ONLINE.ONLINE_RETRY_BACKOFF, ONLINE.ONLINE_RETRY_BACKOFF[2]];
    for (let i = 0; i < steps.length; i++) {
      await vi.advanceTimersByTimeAsync(steps[i] - 1);
      expect(b.calls.init, `before retry ${i + 1}`).toBe(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(b.calls.init, `retry ${i + 1}`).toBe(i + 2);
    }
    expect(s.status).toBe('online'); // the 5th attempt succeeds
  });

  it('retryNow skips the backoff', async () => {
    const b = new MemoryBackend({ initFail: ['error'] });
    const s = new OnlineService({ load: async () => b });
    await s.connect();
    expect(s.status).toBe('error');
    const p = s.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(await p).toBe(true);
  });

  it('SDK import failure → offline, retried on the next operation', async () => {
    let n = 0;
    const s = new OnlineService({
      load: async () => {
        if (n++ === 0) throw new Error('chunk load failed');
        return new MemoryBackend();
      },
    });
    expect(await s.connect()).toBe(false);
    expect(s.status).toBe('offline');
    const p = s.run((b) => b.get('/a'));
    await vi.advanceTimersByTimeAsync(0);
    expect(await p).toEqual({ ok: true, value: null });
  });

  it('navigator offline → offline without loading; network back → connects', async () => {
    let net = false;
    let loads = 0;
    const s = new OnlineService({
      load: async () => {
        loads++;
        return new MemoryBackend();
      },
      isNetworkOnline: () => net,
    });
    expect(await s.connect()).toBe(false);
    expect(s.status).toBe('offline');
    expect(loads).toBe(0);
    net = true;
    s.networkChanged(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.status).toBe('online');
    s.networkChanged(false);
    expect(s.status).toBe('offline');
  });

  it('exceptions never leave the service (throwing / rejecting / hanging ops, listeners)', async () => {
    const b = new MemoryBackend();
    const s = new OnlineService({ load: async () => b });
    s.onStatus(() => {
      throw new Error('listener');
    });
    await s.connect();
    const thrower = (): Promise<never> => {
      throw new Error('sync');
    };
    expect(await s.run(thrower)).toEqual({ ok: false, reason: 'error' });
    expect(await s.run(() => Promise.reject(new Error('async')))).toEqual({ ok: false, reason: 'error' });
    const p = s.run(() => new Promise<never>(() => {}));
    await vi.advanceTimersByTimeAsync(ONLINE.ONLINE_OP_TIMEOUT);
    expect(await p).toEqual({ ok: false, reason: 'timeout' });
    const bad: Backend = { ...b, init: () => Promise.reject(new Error('boom')) } as unknown as Backend;
    const s2 = new OnlineService({ load: async () => bad });
    expect(await s2.connect()).toBe(false);
    expect(s2.status).toBe('error');
  });

  it('idle disconnect after RANK_IDLE_DISCONNECT, reconnect on the next operation', async () => {
    const b = new MemoryBackend();
    const s = new OnlineService({ load: async () => b });
    await s.connect();
    await s.run((x) => x.get('/a'));
    await vi.advanceTimersByTimeAsync(RANK.RANK_IDLE_DISCONNECT - 1);
    expect(s.status).toBe('online');
    await s.run((x) => x.get('/a')); // an operation restarts the timer
    await vi.advanceTimersByTimeAsync(RANK.RANK_IDLE_DISCONNECT - 1);
    expect(s.status).toBe('online');
    await vi.advanceTimersByTimeAsync(1);
    expect(s.status).toBe('idle');
    expect(b.calls.goOffline).toBe(1);
    const p = s.run((x) => x.get('/a'));
    await vi.advanceTimersByTimeAsync(0);
    expect((await p).ok).toBe(true);
    expect(b.calls.goOnline).toBe(1);
    expect(s.status).toBe('online');
    expect(b.calls.init).toBe(1); // no new sign-in
  });

  it('keepAlive holds the connection (rooms)', async () => {
    const b = new MemoryBackend();
    const s = new OnlineService({ load: async () => b });
    await s.connect();
    const release = s.keepAlive();
    await vi.advanceTimersByTimeAsync(RANK.RANK_IDLE_DISCONNECT * 3);
    expect(s.status).toBe('online');
    release();
    await vi.advanceTimersByTimeAsync(RANK.RANK_IDLE_DISCONNECT);
    expect(s.status).toBe('idle');
  });

  it('a dropped connection → offline, back → online (listeners see it)', async () => {
    const b = new MemoryBackend();
    const s = new OnlineService({ load: async () => b });
    await s.connect();
    const seen = track(s);
    b.setConnected(false);
    b.setConnected(true);
    expect(seen).toEqual(['offline', 'online']);
  });
});

describe('FirebaseBackend error mapping', () => {
  it('PERMISSION_DENIED → denied, network → offline, else error', () => {
    expect(mapFirebaseError(new Error('PERMISSION_DENIED: Permission denied'))).toBe('denied');
    expect(mapFirebaseError({ code: 'auth/network-request-failed' })).toBe('offline');
    expect(mapFirebaseError(new Error('quota exceeded'))).toBe('error');
    expect(ok(1)).toEqual({ ok: true, value: 1 });
  });
});
