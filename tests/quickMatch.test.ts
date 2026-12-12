// SPEC 16.15 / 16.14: quick match over MemoryBackend with the rules (ONLINE_RULES) — the candidate choice
// (stale / full / racing / private / protocol / version / expired left out, most players first), the next
// candidate after a failed join, a public room when there is none, two players pressing together ending in
// one room, the lone host's move to a busier room, and the public auto start.
import { describe, expect, it } from 'vitest';
import { MP } from '../src/config/mp';
import { MemoryBackend, MemoryDb } from '../src/online/backend/MemoryBackend';
import { ONLINE_RULES } from '../src/online/backend/roomRules';
import { LOBBIES_PATH, pickLobbies } from '../src/online/mp/LobbyIndex';
import { joinBusierRoom, quickMatch } from '../src/online/mp/QuickMatch';
import { Room, type RoomEnv, type RoomSettings } from '../src/online/mp/Room';

const flush = async (n = 3) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

const SET: Omit<RoomSettings, 'visibility'> = { course: 'bayside', courseVersion: 2, mode: 'survival', bosozoku: 'auto' };

function env(p: Partial<RoomEnv> = {}): RoomEnv {
  return { appVersion: 'test', courseVersion: (id) => (id === 'bayside' || id === 'midtown' ? 2 : null), ...p };
}

let seq = 0;
async function client(db: MemoryDb): Promise<MemoryBackend> {
  const b = new MemoryBackend({ uid: `q${seq++}`, db, rules: ONLINE_RULES });
  await b.init();
  return b;
}

/** A public room of `n` players (the host + n − 1 READY guests) with code `code`. */
async function publicRoom(db: MemoryDb, code: number, n: number, s: Partial<RoomSettings> = {}): Promise<Room[]> {
  const h = await client(db);
  const c = await Room.create(h, h.uid, `H${code}`, { ...SET, visibility: 'public', ...s }, env({ codeRand: () => code }));
  if (!c.ok) throw new Error(c.reason);
  const out = [c.room];
  for (let i = 1; i < n; i++) {
    const b = await client(db);
    const j = await Room.join(b, b.uid, `G${i}`, c.room.code, env(), { ready: true });
    if (!j.ok) throw new Error(j.reason);
    out.push(j.room);
  }
  await flush();
  return out;
}

const qm = (b: MemoryBackend, extra: Partial<Parameters<typeof quickMatch>[0]> = {}) =>
  quickMatch({ b, uid: b.uid, name: b.uid.toUpperCase(), env: env(), settings: () => SET, sleep: () => Promise.resolve(), rand: () => 0, ...extra });

const lobbies = (db: MemoryDb) => ((db.root.v1 as Record<string, unknown> | undefined)?.lobbies ?? {}) as Record<string, Record<string, number>>;

describe('quick match: candidates', () => {
  it('leaves out stale / full / protocol / version / expired / broken entries; most players first, then the oldest', () => {
    const now = 10_000_000;
    const e = (count: number, createdAt: number, p: Record<string, unknown> = {}) => ({ course: 'bayside', mode: 'survival', count, protocol: 1, boardKey: 'bayside_v2', createdAt, updatedAt: now - 1000, ...p });
    const rows: Array<[string, unknown]> = [
      ['0001', e(1, now - 5000)],
      ['0002', e(2, now - 4000)],
      ['0003', e(2, now - 9000)],
      ['0004', e(3, now - 1000)],
      ['0005', e(4, now - 1000)], // full
      ['0006', e(2, now - 1000, { updatedAt: now - MP.LOBBY_STALE - 1 })], // stale
      ['0007', e(2, now - 1000, { protocol: 99 })],
      ['0008', e(2, now - 1000, { boardKey: 'bayside_v1' })], // other course data
      ['0009', e(2, now - 1000, { course: 'nowhere', boardKey: 'nowhere_v2' })],
      ['0010', e(2, now - MP.ROOM_TTL)], // expired
      ['0011', { count: 'x' }],
    ];
    const { list, skipped } = pickLobbies(rows, { now, courseVersion: env().courseVersion });
    expect(list.map((c) => c.code)).toEqual(['0004', '0003', '0002', '0001']);
    expect(Object.fromEntries(skipped.map((s) => [s.code, s.reason]))).toEqual({
      '0005': 'count',
      '0006': 'stale',
      '0007': 'protocol',
      '0008': 'version',
      '0009': 'version',
      '0010': 'expired',
      '0011': 'bad',
    });
    expect(pickLobbies(rows, { now, courseVersion: env().courseVersion, exclude: '0004', minCount: 2 }).list.map((c) => c.code)).toEqual(['0003', '0002']);
  });
});

describe('quick match: joining', () => {
  it('joins the busiest compatible room READY', async () => {
    const db = new MemoryDb();
    await publicRoom(db, 1111, 1);
    await publicRoom(db, 2222, 2);
    await publicRoom(db, 3333, 2, { course: 'midtown' });
    const me = await client(db);
    const r = await qm(me);
    expect(r.ok && !r.created).toBe(true);
    if (!r.ok) return;
    expect(r.room.code).toBe('2222'); // 2 players, older than 3333
    expect(r.room.myReady).toBe(true);
    await flush();
    expect(lobbies(db)['2222'].count).toBe(3);
  });

  it('a room that started / went private / filled up is skipped (and its entry swept when allowed)', async () => {
    const db = new MemoryDb();
    const [racing] = await publicRoom(db, 1111, 3);
    const [priv] = await publicRoom(db, 2222, 3);
    await publicRoom(db, 3333, 2);
    // the index still says 3 / public, but the rooms changed under it
    (((db.root.v1 as Record<string, unknown>).rooms as Record<string, Record<string, Record<string, unknown>>>)['1111'].meta).state = 'racing';
    (((db.root.v1 as Record<string, unknown>).rooms as Record<string, Record<string, Record<string, unknown>>>)['2222'].meta).visibility = 'private';
    const me = await client(db);
    const r = await qm(me);
    expect(r.ok && r.room.code).toBe('3333');
    await flush();
    expect(lobbies(db)['1111']).toBeUndefined();
    expect(lobbies(db)['2222']).toBeUndefined();
    racing.dispose();
    priv.dispose();
  });

  it('no room → a public room of our own (listed, count 1)', async () => {
    const db = new MemoryDb();
    const me = await client(db);
    const r = await qm(me);
    expect(r.ok && r.created).toBe(true);
    if (!r.ok) return;
    expect(r.room.isHost).toBe(true);
    expect(r.room.meta.visibility).toBe('public');
    await flush();
    expect(lobbies(db)[r.room.code].count).toBe(1);
  });

  it('two players pressing together end in one room (the jittered second search)', async () => {
    const db = new MemoryDb();
    const a = await client(db);
    const b = await client(db);
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms / 100));
    const [ra, rb] = await Promise.all([qm(a, { sleep, rand: () => 0 }), qm(b, { sleep, rand: () => 1 })]);
    expect(ra.ok && rb.ok).toBe(true);
    if (!ra.ok || !rb.ok) return;
    expect(ra.created).toBe(true);
    expect(rb.created).toBe(false);
    expect(rb.room.code).toBe(ra.room.code);
  });

  it('offline → the failure; cancelled → nothing left behind', async () => {
    const db = new MemoryDb();
    const me = await client(db);
    me.setConnected(false);
    expect(await qm(me)).toEqual({ ok: false, reason: 'offline' });
    me.setConnected(true);
    let cancel = false;
    const r = await qm(me, {
      sleep: async () => {
        cancel = true;
      },
      cancelled: () => cancel,
    });
    expect(r).toEqual({ ok: false, reason: 'cancelled' });
    expect(Object.keys(lobbies(db))).toEqual([]);
  });
});

describe('quick match: waiting in a public room', () => {
  it('a lone host moves to a room with 2+ players; its own room is closed and unlisted', async () => {
    const db = new MemoryDb();
    await publicRoom(db, 2222, 2);
    const me = await client(db);
    const mine = await Room.create(me, me.uid, 'ME', { ...SET, visibility: 'public' }, env({ codeRand: () => 9999 }));
    expect(mine.ok).toBe(true);
    if (!mine.ok) return;
    await flush();
    expect(await joinBusierRoom({ b: me, uid: me.uid, name: 'ME', env: env() }, '2222')).toBeNull(); // only 2222 is busier and it is excluded
    const moved = await joinBusierRoom({ b: me, uid: me.uid, name: 'ME', env: env() }, mine.room.code);
    expect(moved?.code).toBe('2222');
    await mine.room.leave();
    await flush();
    expect(lobbies(db)['9999']).toBeUndefined();
    expect(lobbies(db)['2222'].count).toBe(3);
  });

  it('auto start: ≥ 2 connected and every guest READY → 10 s (5 s with 4), stopped by an un-READY; the host starts', async () => {
    const db = new MemoryDb();
    const rooms = await publicRoom(db, 4444, 2);
    const [h, g] = rooms;
    const t0 = 1_000_000;
    expect(h.autoStartLeft(t0)).toBe(MP.PUBLIC_AUTOSTART);
    expect(g.autoStartLeft(t0 + 4000)).toBe(MP.PUBLIC_AUTOSTART); // each client on its own clock
    expect(h.autoStartLeft(t0 + 4000)).toBe(MP.PUBLIC_AUTOSTART - 4000);
    await g.setReady(false);
    await flush();
    expect(h.autoStartLeft(t0 + 5000)).toBeNull();
    await g.setReady(true);
    await flush();
    expect(h.autoStartLeft(t0 + 6000)).toBe(MP.PUBLIC_AUTOSTART);
    // two more READY players → full → 5 s
    for (let i = 0; i < 2; i++) {
      const b = await client(db);
      const j = await Room.join(b, b.uid, `X${i}`, '4444', env(), { ready: true });
      expect(j.ok).toBe(true);
    }
    await flush();
    expect(h.autoStartLeft(t0 + 7000)).toBe(MP.PUBLIC_AUTOSTART_FULL - 1000);
    h.hostTick(t0 + 6000 + MP.PUBLIC_AUTOSTART_FULL);
    await flush();
    expect(h.meta.state).toBe('countdown');
    expect(g.meta.round).toBe(1);
    expect(lobbies(db)['4444']).toBeUndefined();
  });

  it('a private lobby never auto-starts; the heartbeat refreshes updatedAt', async () => {
    const db = new MemoryDb();
    const [h] = await publicRoom(db, 5555, 2, { visibility: 'private' });
    expect(h.autoStartLeft(0)).toBeNull();
    await h.setSettings({ visibility: 'public' });
    await flush();
    const before = lobbies(db)['5555'].updatedAt;
    await new Promise((r) => setTimeout(r, 5));
    h.hostTick(Date.now() + MP.LOBBY_HEARTBEAT);
    await flush();
    expect(lobbies(db)['5555'].updatedAt).toBeGreaterThan(before);
    expect(LOBBIES_PATH).toBe('/v1/lobbies');
  });
});

describe('quick match: the ?online=mock world (SPEC 16.13 &mockrooms)', () => {
  it('mockrooms=6: the quick match lands in the live room of 2 (full / racing / private / stale / protocol skipped)', async () => {
    const { COURSES } = await import('../src/courses');
    const { MockBots, seedMockRooms, MOCK_ROOM_KINDS } = await import('../src/online/mp/MockBots');
    const menv = env({ courseVersion: (id) => COURSES.find((c) => c.id === id)?.version ?? null });
    const db = new MemoryDb();
    const bots = new MockBots(db, COURSES, menv, ONLINE_RULES);
    const stop = await seedMockRooms(bots, 6, COURSES);
    expect(MOCK_ROOM_KINDS.length).toBe(6);
    const me = new MemoryBackend({ uid: 'me', db, rules: ONLINE_RULES });
    await me.init();
    const r = await quickMatch({ b: me, uid: 'me', name: 'ME', env: menv, settings: () => SET, sleep: () => Promise.resolve(), rand: () => 0 });
    try {
      expect(r.ok && !r.created).toBe(true);
      if (!r.ok) return;
      expect(r.room.meta.hostUid.startsWith('mock-bot-')).toBe(true);
      expect(r.room.seatCount()).toBe(3);
      await flush();
      const l = lobbies(db);
      expect(l['7002']).toBeUndefined(); // racing: swept
      expect(l['7003']).toBeUndefined(); // private: swept
      expect(l['7001']).toBeDefined(); // full (outdated count 3): not ours to remove
      expect(l['7004']).toBeDefined(); // stale: never fetched
      await r.room.leave();
    } finally {
      stop();
      await bots.dispose();
    }
  }, 20_000);
});
