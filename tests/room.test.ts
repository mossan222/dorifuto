// SPEC 16.3 / 16.4 / 16.9 / 16.10 / 16.14: rooms over MemoryBackend with several clients in one process —
// create, join, full, racing, protocol / course version mismatch, READY → START (same startAt / seed for
// everyone), onDisconnect (lobby: removed, race: connected = false), host takeover, results and the end
// of a race, rematch (round + 1, new seed), leave.
import { describe, expect, it } from 'vitest';
import { MP } from '../src/config/mp';
import { MemoryBackend, MemoryDb } from '../src/online/backend/MemoryBackend';
import { ONLINE_RULES } from '../src/online/backend/roomRules';
import { Room, type RoomEnv, type RoomSettings } from '../src/online/mp/Room';
import { raceOver } from '../src/online/mp/Standings';

const flush = async (n = 1) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

const SETTINGS: RoomSettings = { course: 'bayside', courseVersion: 2, mode: 'survival', bosozoku: 'auto', visibility: 'private' };

function env(p: Partial<RoomEnv> = {}): RoomEnv {
  return { appVersion: 'test', courseVersion: (id) => (id === 'bayside' ? 2 : id === 'midtown' ? 2 : null), ...p };
}

async function clients(n: number, db = new MemoryDb()): Promise<MemoryBackend[]> {
  const out: MemoryBackend[] = [];
  for (let i = 0; i < n; i++) {
    const b = new MemoryBackend({ uid: `u${i}`, db, rules: ONLINE_RULES }); // database.rules.json (SPEC 16.11)
    await b.init();
    out.push(b);
  }
  return out;
}

async function openRoom(bs: MemoryBackend[], codeRand = () => 1234): Promise<Room[]> {
  const c = await Room.create(bs[0], bs[0].uid, 'HOST', SETTINGS, env({ codeRand }));
  if (!c.ok) throw new Error(c.reason);
  const rooms = [c.room];
  for (const b of bs.slice(1)) {
    const j = await Room.join(b, b.uid, b.uid.toUpperCase(), c.room.code, env());
    if (!j.ok) throw new Error(j.reason);
    rooms.push(j.room);
  }
  await flush();
  return rooms;
}

const roomData = (db: MemoryDb, code: string) => ((db.root.v1 as Record<string, unknown>).rooms as Record<string, Record<string, unknown>>)[code];

describe('room: create / join', () => {
  it('create: lobby, host, seat 0; four seats, the fifth is full', async () => {
    const bs = await clients(5);
    const rooms = await openRoom(bs.slice(0, 4));
    const [a] = rooms;
    expect(a.code).toBe('1234');
    expect(a.isHost).toBe(true);
    expect(a.meta.state).toBe('lobby');
    expect(a.meta.round).toBe(0);
    expect(a.meta.protocol).toBe(MP.MP_PROTOCOL);
    expect(rooms.map((r) => r.mySlot)).toEqual([0, 1, 2, 3]);
    expect(a.playerList().map((p) => p.name)).toEqual(['HOST', 'U1', 'U2', 'U3']);
    const e = await Room.join(bs[4], 'u4', 'U4', '1234', env());
    expect(e).toEqual({ ok: false, reason: 'full' });
  });

  it('not found / closed / expired, version mismatch, racing', async () => {
    const bs = await clients(3);
    expect(await Room.join(bs[1], 'u1', 'x', '9999', env())).toEqual({ ok: false, reason: 'notFound' });
    const [a] = await openRoom(bs.slice(0, 1));
    expect(await Room.join(bs[1], 'u1', 'x', a.code, env({ protocol: MP.MP_PROTOCOL + 1 }))).toEqual({ ok: false, reason: 'version' });
    expect(await Room.join(bs[1], 'u1', 'x', a.code, env({ courseVersion: () => 1 }))).toEqual({ ok: false, reason: 'version' });
    // START with debug min players 1 → the room is racing
    expect((await a.start(1)).ok).toBe(true);
    expect(await Room.join(bs[1], 'u1', 'x', a.code, env())).toEqual({ ok: false, reason: 'racing' });
    // expired
    const meta = roomData(bs[0].db, a.code).meta as Record<string, unknown>;
    meta.state = 'lobby';
    meta.expiresAt = bs[0].serverNow() - 1;
    expect(await Room.join(bs[2], 'u2', 'x', a.code, env())).toEqual({ ok: false, reason: 'notFound' });
  });

  it('a closed / expired code is reused on create; a live one is skipped', async () => {
    const db = new MemoryDb();
    const bs = await clients(2, db);
    const now = bs[0].serverNow();
    db.root = {
      v1: {
        rooms: {
          '0001': { meta: { state: 'lobby', expiresAt: now + 60_000, hostUid: 'live' } },
          '0002': { meta: { state: 'closed', expiresAt: now + 60_000, hostUid: 'old' }, players: { ghost: { name: 'g', slot: 1 } }, slots: { '1': 'ghost' } },
        },
      },
    };
    let i = 0;
    const c = await Room.create(bs[0], 'u0', 'H', SETTINGS, env({ codeRand: () => [1, 2][i++] }));
    expect(c.ok && c.room.code).toBe('0002');
    const r = roomData(db, '0002');
    expect(Object.keys(r.players as object)).toEqual(['u0']); // the old room's leftovers are gone
    expect(r.slots).toEqual({ '0': 'u0' });
    expect((roomData(db, '0001').meta as { hostUid: string }).hostUid).toBe('live');
  });
});

describe('room: READY / START', () => {
  it('START needs every other player READY and ≥ MP_MIN_PLAYERS; everyone gets the same startAt / seed', async () => {
    const bs = await clients(3);
    const [a, b, c] = await openRoom(bs);
    expect(b.startBlock()).toBe('notHost');
    expect(a.startBlock()).toBe('ready');
    expect((await a.start()).ok).toBe(false);
    await b.setReady(true);
    await c.setReady(true);
    await flush();
    expect(a.startBlock()).toBe(null);
    const t0 = bs[0].serverNow();
    expect((await a.start()).ok).toBe(true);
    await flush();
    for (const r of [a, b, c]) {
      expect(r.meta.state).toBe('countdown');
      expect(r.meta.round).toBe(1);
    }
    expect(new Set([a, b, c].map((r) => r.meta.startAt)).size).toBe(1);
    expect(new Set([a, b, c].map((r) => r.meta.trafficSeed)).size).toBe(1);
    expect(a.meta.trafficSeed).toBeGreaterThan(0);
    expect(a.meta.startAt! - t0).toBeGreaterThanOrEqual(MP.MP_START_DELAY - 5);
    expect(a.meta.startAt! - t0).toBeLessThan(MP.MP_START_DELAY + 100);
    // READY flags are cleared for the next time
    await flush();
    expect(a.playerList().every((p) => !p.ready)).toBe(true);
  });

  it('one player cannot start without ?debug (MP_MIN_PLAYERS = 2)', async () => {
    const [a] = await openRoom(await clients(1));
    expect(a.startBlock()).toBe('players');
    expect(a.startBlock(1)).toBe(null);
  });

  it('host settings reach the guests (lobby only)', async () => {
    const [a, b] = await openRoom(await clients(2));
    expect((await b.setSettings({ mode: 'timeattack' })).ok).toBe(false);
    await a.setSettings({ course: 'midtown', courseVersion: 2, mode: 'timeattack', bosozoku: 'off' });
    await flush();
    expect([b.meta.course, b.meta.mode, b.meta.bosozoku]).toEqual(['midtown', 'timeattack', 'off']);
  });
});

describe('room: disconnects and the host', () => {
  it('lobby: a dropped guest is removed with its seat', async () => {
    const bs = await clients(3);
    const [a] = await openRoom(bs);
    bs[1].setConnected(false);
    await flush();
    expect(a.playerList().map((p) => p.uid)).toEqual(['u0', 'u2']);
    expect(a.slots['1']).toBeUndefined();
  });

  it('race: a dropped player stays with connected = false, its seat kept and its frame gone', async () => {
    const bs = await clients(3);
    const [a, b, c] = await openRoom(bs);
    await b.setReady(true);
    await c.setReady(true);
    await flush();
    await a.start();
    await flush();
    c.sendState({ q: 1, t: 0, s: 0, d: 0, h: 0, y: 0, vs: 0, vd: 0, vy: 0, f: 0, o: 0 });
    await flush();
    expect((roomData(bs[0].db, a.code).state as object)['u2' as never]).toBeDefined();
    bs[2].goOffline();
    await flush();
    const p = a.players.u2;
    expect(p.connected).toBe(false);
    expect(a.slots['2']).toBe('u2');
    expect((roomData(bs[0].db, a.code).state as object | undefined)?.['u2' as never]).toBeUndefined();
    // back online: connected again, ops re-armed
    bs[2].goOnline();
    await flush();
    await flush();
    expect(a.players.u2.connected).toBe(true);
    // race phase: player (connected = false) + frame; the seat's lobby op is cancelled, not re-set (rules)
    expect([...bs[2].armedDisconnects.keys()].sort()).toEqual([`/v1/rooms/${a.code}/players/u2`, `/v1/rooms/${a.code}/state/u2`]);
    expect(c.meta.state).toBe('countdown');
  });

  it('host gone (lobby) → the connected player with the smallest seat takes over', async () => {
    const bs = await clients(3);
    const [, b, c] = await openRoom(bs);
    bs[0].setConnected(false);
    await flush();
    await flush();
    expect(b.meta.hostUid).toBe('u1');
    expect(b.isHost).toBe(true);
    expect(c.isHost).toBe(false);
  });

  it('host not connected (race) → taken over, the race is unaffected', async () => {
    const bs = await clients(3);
    const [a, b, c] = await openRoom(bs);
    await b.setReady(true);
    await c.setReady(true);
    await flush();
    await a.start();
    await flush();
    const startAt = b.meta.startAt;
    bs[0].goOffline();
    await flush();
    await flush();
    expect(b.meta.hostUid).toBe('u1');
    expect(b.meta.startAt).toBe(startAt);
    expect(b.meta.state).toBe('countdown');
  });

  it('leave: player and seat removed; the last one out closes the room', async () => {
    const bs = await clients(2);
    const [a, b] = await openRoom(bs);
    await b.leave();
    await flush();
    expect(a.playerList().map((p) => p.uid)).toEqual(['u0']);
    expect(bs[1].armedDisconnects.size).toBe(0);
    await a.leave();
    const r = roomData(bs[0].db, a.code);
    expect((r.meta as { state: string }).state).toBe('closed');
    expect(r.players).toBeUndefined();
    // a closed room can be created again with the same code
    const again = await Room.create(bs[1], 'u1', 'H2', SETTINGS, env({ codeRand: () => 1234 }));
    expect(again.ok && again.room.code).toBe('1234');
  });
});

describe('room: results, end, rematch', () => {
  it('everyone finished / time limit → over; rematch: round + 1 and a new seed; back to the lobby', async () => {
    const bs = await clients(3);
    const [a, b, c] = await openRoom(bs);
    await b.setReady(true);
    await c.setReady(true);
    await flush();
    let seed = 1;
    // the seed source is fixed per call so the rematch has to change it
    const ra = a as unknown as { env: RoomEnv };
    ra.env.seedRand = () => seed++ * 1000;
    await a.start();
    await flush();
    await a.markRacing();
    await flush();
    expect(b.meta.state).toBe('racing');
    const racers = () => ['u0', 'u1', 'u2'].map((uid) => ({ uid, connected: a.players[uid]?.connected !== false }));
    const end = (now: number) =>
      raceOver({ racers: racers(), results: a.results['1'] ?? {}, startAt: a.meta.startAt!, timeLimit: 90, grace: MP.MP_RESULT_GRACE, now });
    await a.submitResult(1, { outcome: 'goal', timeMs: 50_000, sU: 1800 });
    await b.submitResult(1, { outcome: 'crash', timeMs: null, sU: 900 });
    await b.submitResult(1, { outcome: 'goal', timeMs: 1, sU: 1 }); // once only
    await flush();
    expect(end(a.meta.startAt! + 60_000)).toBe(false);
    expect(end(a.meta.startAt! + 100_000)).toBe(true); // timeout
    await c.submitResult(1, { outcome: 'retired', timeMs: null, sU: 300 });
    await flush();
    expect(end(a.meta.startAt! + 60_000)).toBe(true);
    expect(a.results['1'].u1.outcome).toBe('crash');
    await a.markResults();
    await flush();
    expect(c.meta.state).toBe('results');
    const seed1 = a.meta.trafficSeed;
    // rematch: everyone READY again → START from results
    await b.setReady(true);
    await c.setReady(true);
    await flush();
    expect((await a.start()).ok).toBe(true);
    await flush();
    expect(b.meta.round).toBe(2);
    expect(b.meta.trafficSeed).not.toBe(seed1);
    await a.markRacing();
    await a.markResults();
    await a.toLobby();
    await flush();
    expect(c.meta.state).toBe('lobby');
    expect((await b.toLobby()).ok).toBe(false); // host only
  });
});

// v1.3 TASKS 6-27 / 6-28: the rematch auto start, the host lost on the result screen, the own connection
describe('room: rematch auto start, host loss after the race, own connection', () => {
  async function toResults(rooms: Room[]): Promise<void> {
    const [a, ...guests] = rooms;
    for (const g of guests) await g.setReady(true);
    await flush();
    expect((await a.start()).ok).toBe(true);
    await flush();
    await a.markRacing();
    await a.markResults();
    await flush();
  }

  it('results: everyone ready (host too) → MP_REMATCH_AUTOSTART, then the host starts round + 1', async () => {
    const bs = await clients(2);
    const rooms = await openRoom(bs);
    const [a, b] = rooms;
    await toResults(rooms);
    expect(b.meta.state).toBe('results');
    const t0 = 5_000_000;
    expect(a.autoStartLeft(t0)).toBeNull();
    await b.setReady(true);
    await flush();
    expect(a.autoStartLeft(t0)).toBeNull(); // the host is not ready yet
    await a.setReady(true);
    await flush();
    expect(a.autoStartLeft(t0)).toBe(MP.MP_REMATCH_AUTOSTART * 1000);
    expect(a.autoStartKind).toBe('rematch');
    await b.setReady(false);
    await flush();
    expect(a.autoStartLeft(t0 + 1000)).toBeNull(); // un-ready stops it
    await b.setReady(true);
    await flush();
    a.autoStartLeft(t0 + 2000);
    b.hostTick(t0 + 2000 + MP.MP_REMATCH_AUTOSTART * 1000); // not the host: nothing
    await flush();
    expect(a.meta.state).toBe('results');
    a.hostTick(t0 + 2000 + MP.MP_REMATCH_AUTOSTART * 1000);
    await flush();
    expect(b.meta.state).toBe('countdown');
    expect(b.meta.round).toBe(2);
    expect(a.playerList().every((p) => !p.ready)).toBe(true); // READY starts over
  });

  it('the host drops on the result screen → a guest takes over and can run the rematch / the lobby', async () => {
    const bs = await clients(3);
    const rooms = await openRoom(bs);
    const [, b, c] = rooms;
    await toResults(rooms);
    bs[0].setConnected(false);
    await flush(6);
    expect(b.isHost).toBe(true);
    expect(c.meta.hostUid).toBe('u1');
    expect(b.players.u0.connected).toBe(false);
    // the dropped host does not hold the rematch up (connected players only)
    await b.setReady(true);
    await c.setReady(true);
    await flush();
    const t0 = 9_000_000;
    expect(b.autoStartLeft(t0)).toBe(MP.MP_REMATCH_AUTOSTART * 1000);
    expect((await b.toLobby()).ok).toBe(true);
    await flush();
    expect(c.meta.state).toBe('lobby');
  });

  it('own connection: offlineSince while away, cleared when back', async () => {
    const bs = await clients(2);
    const [, b] = await openRoom(bs);
    expect(b.offlineSince).toBeNull();
    bs[1].setConnected(false);
    await flush();
    expect(b.offlineSince).not.toBeNull();
    bs[1].setConnected(true);
    await flush(6);
    expect(b.offlineSince).toBeNull();
    expect(b.players.u1).toBeDefined(); // seated again after the lobby removal
  });

  it('a private room refuses a quick-match join; the version check comes first', async () => {
    const bs = await clients(2);
    const [a] = await openRoom(bs.slice(0, 1));
    expect(await Room.join(bs[1], 'u1', 'x', a.code, env(), { requirePublic: true })).toEqual({ ok: false, reason: 'notPublic' });
    expect(await Room.join(bs[1], 'u1', 'x', a.code, env({ protocol: 99 }), { requirePublic: true })).toEqual({ ok: false, reason: 'version' });
  });
});
