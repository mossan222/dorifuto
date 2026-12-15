// Online #1 ghost (SPEC 15.11, v1.4): the compact codec, the /v1/ghosts rules (MemoryBackend mirror of
// database.rules.json), TopGhostService fetch / offer, and the ?online=mock data (a #1 ghost per board × mode).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOP_GHOST } from '../src/config/online';
import { nearFade } from '../src/render/NameTags';
import { COURSES } from '../src/courses';
import { bayside } from '../src/courses/bayside';
import { GAME_MODES } from '../src/gameplay/GameMode';
import { createGhostSample, GhostPlayer, GhostRecorder, type GhostSample } from '../src/gameplay/Ghost';
import { wrapPi } from '../src/physics/math2d';
import { SERVER_TIMESTAMP } from '../src/online/backend/Backend';
import { LB_RULES, MemoryBackend, MemoryDb } from '../src/online/backend/MemoryBackend';
import { createMockBackend } from '../src/online/mock';
import { OnlineService } from '../src/online/OnlineService';
import { OnlineStore } from '../src/online/OnlineStore';
import { boardConfigs, courseBoardKey } from '../src/online/ranking/boardKey';
import { decodeTopGhost, encodeTopGhost, ghostPath, topGhostName, TopGhostService } from '../src/online/ranking/topGhost';
import { saveName } from '../src/online/PlayerName';

const META = { courseId: bayside.id, courseVersion: bayside.version };
const BOARD = courseBoardKey(bayside);

/** A 30 Hz PB ghost of `sec` seconds: a circle of radius 300 m at 40 m/s (θ wraps past ±π), a jump flag. */
function pbGhost(sec: number, meta = META): GhostPlayer {
  const rec = new GhostRecorder();
  const p: GhostSample = createGhostSample();
  for (let k = 0; k <= sec * 120; k++) {
    const t = k / 120;
    const a = (40 * t) / 300;
    p.x = 300 * Math.sin(a);
    p.z = 300 - 300 * Math.cos(a);
    p.y = 10 + Math.sin(t);
    p.heading = wrapPi(a);
    p.sU = 40 * t;
    p.flags = k % 240 < 120 ? 1 : 32;
    rec.step(p);
  }
  return rec.toPlayer(meta);
}

describe('compact #1 ghost codec', () => {
  it('round-trips within a few cm / 0.01 rad, keeps the duration and the flags', () => {
    const g = pbGhost(60);
    const data = encodeTopGhost(g)!;
    const back = decodeTopGhost(data, META)!;
    expect(back.sampleRate).toBe(TOP_GHOST.RATE);
    expect(Math.abs(back.duration - g.duration)).toBeLessThanOrEqual(1 / TOP_GHOST.RATE);
    const a = createGhostSample();
    const b = createGhostSample();
    for (let t = 0; t <= 60; t += 0.37) {
      g.sampleAt(t, a);
      back.sampleAt(t, b);
      // 15 Hz resampling of a 40 m/s circle: the chord error is the main part
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.1);
      expect(Math.abs(a.sU - b.sU)).toBeLessThan(0.05);
      expect(Math.abs(wrapPi(a.heading - b.heading))).toBeLessThan(0.01);
    }
    back.sampleAt(60, b);
    g.sampleAt(60, a);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.05); // the goal pose
    expect(back.flags[0]).toBe(1);
    expect([...back.flags]).toContain(32);
  });

  it('is small: 60 s ≈ 13 000 chars (the 30 Hz PB ghost is ~4× that), 120 s under MAX_CHARS', () => {
    const g60 = pbGhost(60);
    const d60 = encodeTopGhost(g60)!;
    expect(d60.length).toBeLessThan(14_000);
    expect(g60.count * 21 * (4 / 3)).toBeGreaterThan(3.5 * d60.length);
    expect(encodeTopGhost(pbGhost(120))!.length).toBeLessThan(TOP_GHOST.MAX_CHARS);
  });

  it('broken / foreign data decodes to null; a teleport too big for int16 is not encoded', () => {
    const data = encodeTopGhost(pbGhost(5))!;
    expect(decodeTopGhost(data, { courseId: 'midtown', courseVersion: 3 })).toBeNull();
    expect(decodeTopGhost(data, { ...META, courseVersion: 99 })).toBeNull();
    expect(decodeTopGhost(data.slice(0, -8), META)).toBeNull();
    expect(decodeTopGhost('not base64!', META)).toBeNull();
    const n = 20;
    const z = new Float32Array(n);
    const x = new Float32Array(n).map((_, i) => (i < 10 ? 0 : 1000)); // 1 km jump between two samples
    const g = GhostPlayer.fromArrays(META, TOP_GHOST.RATE, { x, y: z, z, heading: z, sU: z, flags: new Uint8Array(n) })!;
    expect(encodeTopGhost(g)).toBeNull();
  });
});

/** Boards config + others on bayside / survival; `me` already ranked at myMs (if given). */
function seeded(others: Record<string, number>, myMs?: number): MemoryDb {
  const db = new MemoryDb();
  const entries: Record<string, unknown> = {};
  for (const [uid, t] of Object.entries(others)) entries[uid] = { name: uid.toUpperCase(), timeMs: t, at: 1, appVersion: 'dev' };
  if (myMs !== undefined) entries.me = { name: 'ME', timeMs: myMs, at: 1, appVersion: 'dev' };
  db.root = { v1: { config: { boards: boardConfigs(COURSES) }, lb: { [BOARD]: { survival: entries } } } };
  return db;
}

function player(db: MemoryDb, uid: string) {
  const b = new MemoryBackend({ uid, db, rules: LB_RULES });
  const online = new OnlineService({ load: async () => b });
  const store = new OnlineStore(null);
  store.mutate((d) => (d.name = uid.toUpperCase()));
  return { b, online, store, svc: new TopGhostService(online, store) };
}

const pbData = (sec: number) => {
  const g = pbGhost(sec);
  // the HDAG base64 the SaveStore keeps
  const rec = new GhostRecorder();
  const s = createGhostSample();
  for (let k = 0; k <= sec * 120; k++) rec.step(g.sampleAt(k / 120, s));
  return rec.encode(META);
};

describe('/v1/ghosts rules (database.rules.json mirror)', () => {
  const rec = (uid: string, timeMs: number) => ({ uid, name: uid.toUpperCase(), timeMs, at: SERVER_TIMESTAMP, data: encodeTopGhost(pbGhost(2))! });

  it('only the own ranked time, only faster than the stored one (or replacing the own)', async () => {
    const db = seeded({ a: 50_000 }, 48_000);
    const me = player(db, 'me');
    const a = player(db, 'a');
    await me.online.connect();
    await a.online.connect();
    const p = ghostPath(BOARD, 'survival');
    expect(await me.b.set(p, rec('me', 47_000))).toEqual({ ok: false, reason: 'denied' }); // not the ranked time
    expect(await me.b.set(p, rec('a', 48_000))).toEqual({ ok: false, reason: 'denied' }); // not me
    expect((await me.b.set(p, rec('me', 48_000))).ok).toBe(true);
    expect(await a.b.set(p, rec('a', 50_000))).toEqual({ ok: false, reason: 'denied' }); // slower
    expect((await me.b.set(p, rec('me', 48_000))).ok).toBe(true); // own replace
    expect(await me.b.set(`${p}/extra`, 1)).toEqual({ ok: false, reason: 'denied' });
    expect(await me.b.set(ghostPath(BOARD, 'race' as 'survival'), rec('me', 48_000))).toEqual({ ok: false, reason: 'denied' });
    expect(await me.b.set(p, { ...rec('me', 48_000), data: 'x'.repeat(TOP_GHOST.MAX_CHARS + 1) })).toEqual({ ok: false, reason: 'denied' });
  });

  it('database.rules.json has the same /v1/ghosts limits', () => {
    const rules = JSON.parse(readFileSync(new URL('../database.rules.json', import.meta.url), 'utf8'));
    const g = rules.rules.v1.ghosts.$board.$mode;
    expect(g['.read']).toBe(true);
    expect(g['.write']).toContain("root.child('v1/lb/' + $board + '/' + $mode + '/' + auth.uid + '/timeMs').val() === newData.child('timeMs').val()");
    expect(g.data['.validate']).toContain(`length <= ${TOP_GHOST.MAX_CHARS}`);
    expect(g.$other['.validate']).toBe(false);
  });
});

describe('TopGhostService', () => {
  it('offer: the #1 uploads its PB ghost; fetch gives it to the others (not to the owner)', async () => {
    const db = seeded({ a: 50_000, b: 55_000 }, 40_000);
    const me = player(db, 'me');
    expect(await me.svc.offer(BOARD, 'survival', 40_000, pbData(40), META)).toBe('sent');
    const stored = db.root.v1 as Record<string, Record<string, Record<string, Record<string, { uid: string; data: string }>>>>;
    expect(stored.ghosts[BOARD].survival.uid).toBe('me');
    expect(await me.svc.fetch(BOARD, 'survival', META)).toBeNull(); // own
    const own = await me.svc.fetch(BOARD, 'survival', META, true);
    expect(own?.name).toBe('ME');
    const a = player(db, 'a');
    const g = await a.svc.fetch(BOARD, 'survival', META);
    expect(g?.name).toBe('ME');
    expect(g?.timeMs).toBe(40_000);
    expect(Math.abs(g!.player.duration - 40)).toBeLessThanOrEqual(1 / TOP_GHOST.RATE);
  });

  it('offer skips: not #1, slower than the stored ghost, ghost of another run, no name / no ghost', async () => {
    const db = seeded({ a: 30_000 }, 40_000);
    const me = player(db, 'me');
    expect(await me.svc.offer(BOARD, 'survival', 40_000, pbData(40), META)).toBe('skip'); // a is faster
    const db2 = seeded({}, 40_000);
    const me2 = player(db2, 'me');
    expect(await me2.svc.offer(BOARD, 'survival', 40_000, pbData(35), META)).toBe('skip'); // the PB ghost is another run
    expect(await me2.svc.offer(BOARD, 'survival', 40_000, null, META)).toBe('skip');
    me2.store.mutate((d) => (d.name = null));
    expect(await me2.svc.offer(BOARD, 'survival', 40_000, pbData(40), META)).toBe('skip');
    // a stored ghost that is at least as fast stays
    const db3 = seeded({}, 40_000);
    (db3.root.v1 as Record<string, unknown>).ghosts = { [BOARD]: { survival: { uid: 'x', name: 'X', timeMs: 39_000, at: 1, data: encodeTopGhost(pbGhost(2))! } } };
    expect(await player(db3, 'me').svc.offer(BOARD, 'survival', 40_000, pbData(40), META)).toBe('skip');
  });

  it('online off / offline / broken data: null, never throws; results are cached', async () => {
    const off = new TopGhostService(new OnlineService({ load: null }), new OnlineStore(null));
    expect(await off.fetch(BOARD, 'survival', META)).toBeNull();
    expect(await off.offer(BOARD, 'survival', 1, pbData(1), META)).toBe('skip');
    const db = seeded({}, 40_000);
    (db.root.v1 as Record<string, unknown>).ghosts = { [BOARD]: { survival: { uid: 'x', name: 'X', timeMs: 39_000, at: 1, data: 'broken' } } };
    const p = player(db, 'me');
    expect(await p.svc.fetch(BOARD, 'survival', META)).toBeNull();
    // the backend cannot be loaded (Firebase missing / offline): null
    const named = new OnlineStore(null);
    named.mutate((d) => (d.name = 'ME'));
    const broken = new TopGhostService(new OnlineService({ load: async () => Promise.reject(new Error('no firebase')) }), named);
    expect(await broken.fetch(BOARD, 'survival', META)).toBeNull();
    expect(await broken.offer(BOARD, 'survival', 40_000, pbData(40), META)).toBe('failed');
    // cached: a later read does not reach the database again
    db.root = {};
    expect(await p.svc.fetch(BOARD, 'survival', META)).toBeNull();
  });
});

describe('#1 ghost tag name (never a stale default name)', () => {
  const ghosts = (db: MemoryDb) => (db.root.v1 as Record<string, Record<string, Record<string, Record<string, { uid: string; name: string }>>>>).ghosts[BOARD].survival;

  it('topGhostName: ranking name > stored ghost name > ???', () => {
    expect(topGhostName('DRIVER-0421', 'KAZE')).toBe('KAZE');
    expect(topGhostName('KAZE', null)).toBe('KAZE');
    expect(topGhostName('', undefined)).toBe('???');
    expect(topGhostName(undefined, '  ')).toBe('???');
    expect(topGhostName(undefined, 'KAZE')).toBe('KAZE');
  });

  it('an old ghost stored as DRIVER-#### (or without a name) shows the #1 ranking name', async () => {
    const db = seeded({}, 40_000);
    (db.root.v1 as Record<string, Record<string, Record<string, Record<string, { name: string }>>>>).lb[BOARD].survival.me.name = 'KAZE';
    (db.root.v1 as Record<string, unknown>).ghosts = { [BOARD]: { survival: { uid: 'me', name: 'DRIVER-0421', timeMs: 40_000, at: 1, data: encodeTopGhost(pbGhost(40))! } } };
    expect((await player(db, 'a').svc.fetch(BOARD, 'survival', META))?.name).toBe('KAZE');
    delete (ghosts(db) as Partial<{ name: string }>).name;
    expect((await player(db, 'b').svc.fetch(BOARD, 'survival', META))?.name).toBe('KAZE');
  });

  it('no name at the goal → register and send: the ghost carries the registered name', async () => {
    const db = seeded({ a: 50_000 }, 40_000);
    const me = player(db, 'me');
    me.store.mutate((d) => (d.name = null));
    expect(await me.svc.offer(BOARD, 'survival', 40_000, pbData(40), META)).toBe('skip'); // not registered yet
    me.store.mutate((d) => (d.onlineBest[BOARD] = { survival: 40_000 }));
    expect((await saveName(me.online, me.store, 'KAZE', [BOARD])).ok).toBe(true);
    expect(await me.svc.offer(BOARD, 'survival', 40_000, pbData(40), META)).toBe('sent');
    expect(ghosts(db).name).toBe('KAZE');
    expect((await player(db, 'a').svc.fetch(BOARD, 'survival', META))?.name).toBe('KAZE');
  });

  it('a rename after taking #1 renames the ghost too (and the tag follows)', async () => {
    const db = seeded({ a: 50_000 }, 40_000);
    const me = player(db, 'me');
    me.store.mutate((d) => (d.name = 'DRIVER-0421'));
    expect(await me.svc.offer(BOARD, 'survival', 40_000, pbData(40), META)).toBe('sent');
    const a = player(db, 'a');
    expect((await a.svc.fetch(BOARD, 'survival', META))?.name).toBe('ME'); // ranking name wins
    me.store.mutate((d) => (d.onlineBest[BOARD] = { survival: 40_000 }));
    expect((await saveName(me.online, me.store, 'KAZE', [BOARD])).ok).toBe(true);
    expect(ghosts(db).name).toBe('KAZE');
    a.svc.clear();
    expect((await a.svc.fetch(BOARD, 'survival', META))?.name).toBe('KAZE');
    // somebody else's ghost is never renamed
    const b = player(db, 'a');
    b.store.mutate((d) => (d.onlineBest[BOARD] = { survival: 50_000 }));
    await saveName(b.online, b.store, 'OTHER', [BOARD]);
    expect(ghosts(db)).toMatchObject({ uid: 'me', name: 'KAZE' });
  });
});

describe('?online=mock: a #1 ghost on every board × mode (SPEC 15.11)', () => {
  it('decodes for its course, belongs to the #1 entry, ends at the #1 time', async () => {
    const b = createMockBackend(COURSES);
    const online = new OnlineService({ load: async () => b });
    const svc = new TopGhostService(online, new OnlineStore(null));
    for (const c of COURSES) {
      for (const mode of GAME_MODES) {
        const board = courseBoardKey(c);
        const g = await svc.fetch(board, mode, { courseId: c.id, courseVersion: c.version });
        expect(g, `${board} ${mode}`).not.toBeNull();
        const lb = (b.db.root.v1 as Record<string, Record<string, Record<string, Record<string, { timeMs: number; name: string }>>>>).lb[board][mode];
        const best = Object.values(lb).reduce((m, e) => (e.timeMs < m.timeMs ? e : m));
        expect(g!.timeMs).toBe(best.timeMs);
        expect(g!.name).toBe(best.name);
        expect(Math.abs(g!.player.duration - best.timeMs / 1000)).toBeLessThanOrEqual(1 / TOP_GHOST.RATE);
      }
    }
  });
});

describe('#1 ghost name tag (subdued)', () => {
  it('is small and faint, and fades out as the own car closes in', () => {
    expect(TOP_GHOST.TAG_SCALE).toBeGreaterThanOrEqual(0.55);
    expect(TOP_GHOST.TAG_SCALE).toBeLessThanOrEqual(0.6);
    expect(TOP_GHOST.TAG_OPACITY).toBeGreaterThanOrEqual(0.4);
    expect(TOP_GHOST.TAG_OPACITY).toBeLessThanOrEqual(0.45);
    const { TAG_FADE_NEAR: n, TAG_FADE_FAR: f } = TOP_GHOST;
    expect(f).toBe(25);
    expect(nearFade(100, n, f)).toBe(1);
    expect(nearFade(f, n, f)).toBe(1);
    expect(nearFade((n + f) / 2, n, f)).toBeCloseTo(0.5);
    expect(nearFade(n, n, f)).toBe(0);
    expect(nearFade(0, n, f)).toBe(0);
  });
});
