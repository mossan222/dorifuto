// SPEC 16.15 / 16.11 / 16.14: the public room index /v1/lobbies over MemoryBackend with the rules of
// database.rules.json (ONLINE_RULES) — every way an entry goes away (full, START, private, host drop, all
// gone, stale sweep), coming back (back to the lobby, public again, takeover), and what the rules refuse.
import { describe, expect, it } from 'vitest';
import { MP } from '../src/config/mp';
import { MemoryBackend, MemoryDb } from '../src/online/backend/MemoryBackend';
import { ONLINE_RULES } from '../src/online/backend/roomRules';
import { LOBBIES_PATH, lobbyListed, lobbyRemovable } from '../src/online/mp/LobbyIndex';
import { Room, type RoomEnv, type RoomSettings } from '../src/online/mp/Room';

const flush = async (n = 3) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

const PUBLIC: RoomSettings = { course: 'bayside', courseVersion: 2, mode: 'survival', bosozoku: 'auto', visibility: 'public' };

function env(p: Partial<RoomEnv> = {}): RoomEnv {
  return { appVersion: 'test', courseVersion: (id) => (id === 'bayside' || id === 'midtown' ? 2 : null), ...p };
}

async function clients(n: number, db = new MemoryDb()): Promise<MemoryBackend[]> {
  const out: MemoryBackend[] = [];
  for (let i = 0; i < n; i++) {
    const b = new MemoryBackend({ uid: `u${i}`, db, rules: ONLINE_RULES });
    await b.init();
    out.push(b);
  }
  return out;
}

async function openRoom(bs: MemoryBackend[], s: RoomSettings = PUBLIC, code = 1234): Promise<Room[]> {
  const c = await Room.create(bs[0], bs[0].uid, 'HOST', s, env({ codeRand: () => code }));
  if (!c.ok) throw new Error(c.reason);
  const rooms = [c.room];
  for (const b of bs.slice(1)) {
    const j = await Room.join(b, b.uid, b.uid.toUpperCase(), c.room.code, env(), { ready: true });
    if (!j.ok) throw new Error(j.reason);
    rooms.push(j.room);
  }
  await flush();
  return rooms;
}

const v1 = (db: MemoryDb) => db.root.v1 as Record<string, Record<string, Record<string, unknown>>>;
const entry = (db: MemoryDb, code = '1234') => v1(db).lobbies?.[code] as { count: number; createdAt: number; updatedAt: number; boardKey: string } | undefined;

describe('lobby index: the invariant', () => {
  it('listed only while public, waiting and 1–3 players', () => {
    expect(lobbyListed('public', 'lobby', 1)).toBe(true);
    expect(lobbyListed('public', 'lobby', 3)).toBe(true);
    expect(lobbyListed('public', 'lobby', 4)).toBe(false);
    expect(lobbyListed('public', 'lobby', 0)).toBe(false);
    expect(lobbyListed('private', 'lobby', 2)).toBe(false);
    expect(lobbyListed('public', 'countdown', 2)).toBe(false);
  });

  it('removable by anyone: stale, or the room is no longer a public lobby', () => {
    const now = 1_000_000;
    expect(lobbyRemovable({ updatedAt: now - MP.LOBBY_STALE - 1 }, { state: 'lobby', visibility: 'public' }, now)).toBe(true);
    expect(lobbyRemovable({ updatedAt: now }, { state: 'lobby', visibility: 'public' }, now)).toBe(false);
    expect(lobbyRemovable({ updatedAt: now }, { state: 'racing', visibility: 'public' }, now)).toBe(true);
    expect(lobbyRemovable({ updatedAt: now }, { state: 'lobby', visibility: 'private' }, now)).toBe(true);
    expect(lobbyRemovable({ updatedAt: now }, null, now)).toBe(true);
  });
});

describe('lobby index: registered and removed with the room', () => {
  it('a public room is listed on create (count 1, boardKey), a private one never', async () => {
    const db = new MemoryDb();
    const bs = await clients(2, db);
    await openRoom([bs[0]]);
    expect(entry(db)).toMatchObject({ count: 1, course: 'bayside', mode: 'survival', protocol: MP.MP_PROTOCOL, boardKey: 'bayside_v2' });
    await openRoom([bs[1]], { ...PUBLIC, visibility: 'private' }, 4321);
    expect(entry(db, '4321')).toBeUndefined();
  });

  it('joins count up; the 4th player removes it; a leave from full lists it again with 3', async () => {
    const db = new MemoryDb();
    const bs = await clients(4, db);
    const rooms = await openRoom(bs.slice(0, 3));
    expect(entry(db)?.count).toBe(3);
    const created = entry(db)!.createdAt;
    const j = await Room.join(bs[3], 'u3', 'U3', '1234', env(), { ready: true });
    expect(j.ok).toBe(true);
    await flush();
    expect(entry(db)).toBeUndefined();
    await rooms[2].leave();
    await flush();
    expect(entry(db)?.count).toBe(3);
    expect(entry(db)!.createdAt).toBeGreaterThanOrEqual(created);
  });

  it('START removes it in the same update; back to the lobby lists it again', async () => {
    const db = new MemoryDb();
    const bs = await clients(2, db);
    const [a] = await openRoom(bs);
    expect(entry(db)?.count).toBe(2);
    expect((await a.start()).ok).toBe(true);
    await flush();
    expect(entry(db)).toBeUndefined();
    expect(a.meta.state).toBe('countdown');
    await a.markRacing();
    await a.markResults();
    await flush();
    expect(entry(db)).toBeUndefined();
    expect((await a.toLobby()).ok).toBe(true);
    await flush();
    expect(entry(db)?.count).toBe(2);
  });

  it('private removes it, public again registers it; settings update it', async () => {
    const db = new MemoryDb();
    const bs = await clients(2, db);
    const [a] = await openRoom(bs);
    expect((await a.setSettings({ visibility: 'private' })).ok).toBe(true);
    await flush();
    expect(entry(db)).toBeUndefined();
    expect((await a.setSettings({ visibility: 'public' })).ok).toBe(true);
    await flush();
    expect(entry(db)?.count).toBe(2);
    expect((await a.setSettings({ course: 'midtown', courseVersion: 2, mode: 'timeattack' })).ok).toBe(true);
    await flush();
    expect(entry(db)).toMatchObject({ course: 'midtown', mode: 'timeattack', boardKey: 'midtown_v2' });
  });

  it('the host drops (lobby): the server removes it; the new host lists the room again', async () => {
    const db = new MemoryDb();
    const bs = await clients(3, db);
    const [, b] = await openRoom(bs);
    expect(bs[0].armedDisconnects.has(`${LOBBIES_PATH}/1234`)).toBe(true);
    expect(bs[1].armedDisconnects.has(`${LOBBIES_PATH}/1234`)).toBe(false);
    bs[0].setConnected(false);
    await flush(6);
    expect(b.isHost).toBe(true);
    expect(entry(db)?.count).toBe(2);
    expect(bs[1].armedDisconnects.has(`${LOBBIES_PATH}/1234`)).toBe(true);
  });

  it('a lone host drops: gone for good; everyone leaving closes the room and removes it', async () => {
    const db = new MemoryDb();
    const bs = await clients(3, db);
    await openRoom([bs[0]]);
    bs[0].setConnected(false);
    await flush();
    expect(entry(db)).toBeUndefined();
    const [a, b] = await openRoom(bs.slice(1), PUBLIC, 5555);
    expect(entry(db, '5555')?.count).toBe(2);
    await b.leave();
    await flush();
    expect(entry(db, '5555')?.count).toBe(1);
    await a.leave();
    await flush();
    expect(entry(db, '5555')).toBeUndefined();
    expect((v1(db).rooms['5555'].meta as { state: string }).state).toBe('closed');
  });
});

describe('lobby index: the rules', () => {
  it('only public waiting rooms with 1–3 players can be listed', async () => {
    const db = new MemoryDb();
    const bs = await clients(1, db);
    const [a] = await openRoom(bs, { ...PUBLIC, visibility: 'private' });
    const e = { course: 'bayside', mode: 'survival', count: 1, protocol: 1, boardKey: 'bayside_v2', createdAt: { '.sv': 'timestamp' }, updatedAt: { '.sv': 'timestamp' } };
    expect((await bs[0].set(`${LOBBIES_PATH}/1234`, e)).ok).toBe(false); // private
    await a.setSettings({ visibility: 'public' });
    await flush();
    expect((await bs[0].set(`${LOBBIES_PATH}/1234`, { ...e, count: 4 })).ok).toBe(false); // 4
    expect((await bs[0].set(`${LOBBIES_PATH}/1234`, { ...e, count: 2 })).ok).toBe(true);
    await a.start(1);
    await flush();
    expect((await bs[0].set(`${LOBBIES_PATH}/1234`, e)).ok).toBe(false); // racing
  });

  it('outsiders may remove only stale entries or those of rooms no longer public and waiting', async () => {
    const db = new MemoryDb();
    const bs = await clients(2, db);
    await openRoom([bs[0]]);
    const out = bs[1];
    expect((await out.remove(`${LOBBIES_PATH}/1234`)).ok).toBe(false); // fresh, public lobby
    expect((await out.set(`${LOBBIES_PATH}/1234/count`, 2)).ok).toBe(false); // not a participant
    entry(db)!.updatedAt = Date.now() - MP.LOBBY_STALE - 30_000;
    expect((await out.remove(`${LOBBIES_PATH}/1234`)).ok).toBe(true); // stale
    // an entry whose room started racing
    const [c] = await openRoom([bs[0]], PUBLIC, 7777);
    (v1(db).rooms['7777'].meta as { state: string }).state = 'racing';
    expect(entry(db, '7777')).toBeDefined();
    expect((await out.remove(`${LOBBIES_PATH}/7777`)).ok).toBe(true);
    c.dispose();
  });

  it('rooms: a fifth seat, other players’ frames / results, joining a race and a far startAt are refused', async () => {
    const db = new MemoryDb();
    const bs = await clients(5, db);
    const [a, , , d] = await openRoom(bs.slice(0, 4));
    expect((await bs[4].set('/v1/rooms/1234/slots/4', 'u4')).ok).toBe(false);
    expect((await bs[4].set('/v1/rooms/1234/slots/1', 'u4')).ok).toBe(false); // taken
    expect((await bs[1].set('/v1/rooms/1234/state/u2', { q: 1 })).ok).toBe(false);
    expect((await bs[1].set('/v1/rooms/1234/results/1/u2', { outcome: 'goal' })).ok).toBe(false);
    expect((await bs[1].update('/v1/rooms/1234/meta', { hostUid: 'u1' })).ok).toBe(false); // the host is here
    expect((await bs[0].update('/v1/rooms/1234/meta', { startAt: Date.now() + 60_000 })).ok).toBe(false);
    await d.leave();
    expect((await a.start()).ok).toBe(true);
    await flush();
    expect((await bs[4].set('/v1/rooms/1234/slots/3', 'u4')).ok).toBe(false); // racing
    // the own result once
    expect((await bs[1].set('/v1/rooms/1234/results/1/u1', { outcome: 'goal', timeMs: 1, sU: 1 })).ok).toBe(true);
    expect((await bs[1].set('/v1/rooms/1234/results/1/u1', { outcome: 'goal', timeMs: 2, sU: 1 })).ok).toBe(false);
  });
});
