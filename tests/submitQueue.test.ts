import { describe, expect, it } from 'vitest';
import { COURSES } from '../src/courses';
import { fail } from '../src/online/backend/Backend';
import { LB_RULES, MemoryBackend, MemoryDb } from '../src/online/backend/MemoryBackend';
import { OnlineService } from '../src/online/OnlineService';
import { OnlineStore, type PendingEntry } from '../src/online/OnlineStore';
import { boardConfigs } from '../src/online/ranking/boardKey';
import { RankingService } from '../src/online/ranking/Ranking';
import { SubmitQueue } from '../src/online/ranking/submitQueue';
import type { StorageLike } from '../src/save/SaveStore';

const B = 'bayside_v2';
const pe = (timeMs: number): PendingEntry => ({
  timeMs,
  splitsMs: [Math.round(timeMs * 0.3), Math.round(timeMs * 0.6), Math.round(timeMs * 0.85), timeMs],
  appVersion: 'v0.1.0 (test)',
  input: 'kb',
  mp: false,
});

function memStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

async function setup(opts: { own?: number; name?: string | null } = {}) {
  const db = new MemoryDb();
  db.root = { v1: { config: { boards: boardConfigs(COURSES) } } };
  if (opts.own !== undefined) {
    db.root.v1 = { ...(db.root.v1 as object), lb: { [B]: { survival: { me: { name: 'ME', timeMs: opts.own, at: 1, appVersion: 'dev' } } } } };
  }
  const b = new MemoryBackend({ uid: 'me', db, rules: LB_RULES });
  const online = new OnlineService({ load: async () => b });
  await online.connect();
  const store = new OnlineStore(null);
  if (opts.name !== null) store.mutate((d) => (d.name = opts.name ?? 'ME'));
  return { b, db, online, store, q: new SubmitQueue(store, online) };
}

describe('SubmitQueue (SPEC 15.6)', () => {
  it('keeps the fastest run per board × mode only', async () => {
    const { q, store } = await setup();
    expect(q.offer(B, 'survival', pe(55_000))).toBe(true);
    expect(q.offer(B, 'survival', pe(56_000))).toBe(false);
    expect(q.offer(B, 'survival', pe(55_000))).toBe(false);
    expect(q.offer(B, 'survival', pe(54_000))).toBe(true);
    expect(q.offer(B, 'timeattack', pe(57_000))).toBe(true);
    expect(q.offer('midtown_v2', 'survival', pe(40_000))).toBe(true);
    const p = store.get().pending;
    expect(p[B]?.survival?.timeMs).toBe(54_000);
    expect(p[B]?.timeattack?.timeMs).toBe(57_000);
    expect(Object.keys(p)).toEqual([B, 'midtown_v2']);
  });

  it('a run not faster than the known server record is not queued', async () => {
    const { q, store } = await setup();
    store.mutate((d) => (d.onlineBest[B] = { survival: 50_000 }));
    expect(q.offer(B, 'survival', pe(50_000))).toBe(false);
    expect(q.offer(B, 'survival', pe(50_500))).toBe(false);
    expect(q.offer(B, 'survival', pe(49_999))).toBe(true);
  });

  it('flush sends, updates onlineBest and clears the pending run', async () => {
    const { q, store, b } = await setup();
    q.offer(B, 'survival', pe(55_000));
    const out = await q.flush();
    expect(out).toEqual([{ board: B, mode: 'survival', kind: 'sent', timeMs: 55_000 }]);
    expect(store.get().onlineBest[B]?.survival).toBe(55_000);
    expect(store.get().pending).toEqual({});
    const g = await b.get<{ name: string; timeMs: number; at: number; appVersion: string; splitsMs: number[] }>(`/v1/lb/${B}/survival/me`);
    expect(g.ok && g.value).toMatchObject({ name: 'ME', timeMs: 55_000, appVersion: 'v0.1.0 (test)', input: 'kb', mp: false });
    expect(g.ok && typeof g.value?.at).toBe('number'); // server time
  });

  it('offline: kept, then sent when the service comes online', async () => {
    const { q, store, b, online } = await setup();
    b.setConnected(false);
    expect(online.status).toBe('offline');
    q.offer(B, 'survival', pe(55_000));
    expect(await q.flush()).toEqual([]);
    expect(store.get().pending[B]?.survival?.timeMs).toBe(55_000);
    b.setConnected(true);
    expect(online.status).toBe('online');
    expect((await q.flush())[0]).toMatchObject({ kind: 'sent' });
    expect(store.get().pending).toEqual({});
  });

  it('RankingService flushes by itself when the service comes back online', async () => {
    const db = new MemoryDb();
    db.root = { v1: { config: { boards: boardConfigs(COURSES) } } };
    const b = new MemoryBackend({ uid: 'me', db, rules: LB_RULES });
    const online = new OnlineService({ load: async () => b });
    const store = new OnlineStore(null);
    store.mutate((d) => (d.name = 'ME'));
    const svc = new RankingService(online, store, COURSES, 'dev');
    await online.connect();
    await new Promise((r) => setTimeout(r, 0));
    b.setConnected(false);
    svc.queue.offer(B, 'survival', pe(55_000));
    b.setConnected(true); // → online → sync + flush
    for (let i = 0; i < 20 && store.get().pending[B]; i++) await new Promise((r) => setTimeout(r, 0));
    expect(store.get().pending).toEqual({});
    expect(store.get().onlineBest[B]?.survival).toBe(55_000);
  });

  it('PERMISSION_DENIED (server record faster): sync onlineBest from the server, drop the run', async () => {
    const { q, store } = await setup({ own: 50_000 });
    q.offer(B, 'survival', pe(52_000)); // onlineBest unknown (new device)
    const out = await q.flush();
    expect(out).toEqual([{ board: B, mode: 'survival', kind: 'rejected', serverMs: 50_000 }]);
    expect(store.get().onlineBest[B]?.survival).toBe(50_000);
    expect(store.get().pending).toEqual({});
  });

  it('other failures keep the run', async () => {
    const { q, store, b } = await setup();
    b.set = async () => fail('error');
    q.offer(B, 'survival', pe(55_000));
    expect(await q.flush()).toEqual([{ board: B, mode: 'survival', kind: 'kept' }]);
    expect(store.get().pending[B]?.survival?.timeMs).toBe(55_000);
  });

  it('no name: nothing is sent (the run waits)', async () => {
    const { q, store } = await setup({ name: null });
    q.offer(B, 'survival', pe(55_000));
    expect(await q.flush()).toEqual([]);
    expect(store.get().pending[B]?.survival).toBeDefined();
  });

  it('a course version change drops that board’s pending run', async () => {
    const { q, store } = await setup();
    q.offer('midtown_v1', 'survival', pe(40_000));
    q.offer(B, 'survival', pe(55_000));
    q.dropStale(new Set([B, 'midtown_v2']));
    expect(Object.keys(store.get().pending)).toEqual([B]);
  });

  it('syncBest reads the own records of every board', async () => {
    const { q, store } = await setup({ own: 51_000 });
    store.mutate((d) => (d.onlineBest.skyline_v2 = { timeattack: 1 })); // stale local value
    expect(await q.syncBest(['bayside_v2', 'skyline_v2'])).toBe(true);
    expect(store.get().onlineBest[B]?.survival).toBe(51_000);
    expect(store.get().onlineBest.skyline_v2?.timeattack).toBeUndefined();
    expect(store.get().lastSync).toBeGreaterThan(0);
  });
});

describe('OnlineStore (localStorage hda.v1.online)', () => {
  it('persists and reloads', () => {
    const s = memStorage();
    const a = new OnlineStore(s);
    a.mutate((d) => {
      d.name = 'KAZE';
      d.pending[B] = { survival: pe(55_000) };
      d.onlineBest[B] = { timeattack: 50_000 };
    });
    const b = new OnlineStore(s);
    expect(b.get().name).toBe('KAZE');
    expect(b.get().pending[B]?.survival?.timeMs).toBe(55_000);
    expect(b.get().onlineBest[B]?.timeattack).toBe(50_000);
  });

  it('storage exceptions and broken JSON: works from memory', () => {
    const throwing: StorageLike = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    const a = new OnlineStore(throwing);
    expect(a.get().name).toBeNull();
    a.mutate((d) => (d.name = 'X'));
    expect(a.get().name).toBe('X');
    const s = memStorage();
    s.data.set('hda.v1.online', '{broken');
    expect(new OnlineStore(s).get().pending).toEqual({});
    s.data.set('hda.v1.online', JSON.stringify({ pending: { [B]: { survival: { timeMs: 'x' }, race: pe(1) } }, onlineBest: 5 }));
    const c = new OnlineStore(s);
    expect(c.get().pending).toEqual({});
    expect(c.get().onlineBest).toEqual({});
  });
});
