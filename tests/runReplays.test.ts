// v1.9 ranking replays (docs/SPEC_RANKING_REPLAYS.md): the /v1/runs + lb rp / sk rules (MemoryBackend mirror of
// database.rules.json, one-entry reads only), RunReplayService offer / fetch (LRU cache, shared reads, misses) /
// removeOwn / maintain (backfill, out-of-top clean-up), the ranking rows' hasRun / skin (old records) and the
// ?online=mock data.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RUNS, TOP_GHOST } from '../src/config/online';
import { COURSES } from '../src/courses';
import { bayside } from '../src/courses/bayside';
import { midtown } from '../src/courses/midtown';
import { createGhostSample, GhostPlayer, GhostRecorder, type GhostSample } from '../src/gameplay/Ghost';
import { GAME_MODES } from '../src/gameplay/GameMode';
import { SERVER_TIMESTAMP } from '../src/online/backend/Backend';
import { LB_READ_RULES, LB_RULES, MemoryBackend, MemoryDb } from '../src/online/backend/MemoryBackend';
import { createMockBackend } from '../src/online/mock';
import { OnlineService } from '../src/online/OnlineService';
import { OnlineStore } from '../src/online/OnlineStore';
import { boardConfigs, courseBoardKey } from '../src/online/ranking/boardKey';
import { rankRows, RankingClient, RankingService, type BoardView } from '../src/online/ranking/Ranking';
import { NO_FLAGS } from '../src/online/ranking/eligibility';
import { sectorDistances } from '../src/online/ranking/boardKey';
import { beyondKeep, parseRun, rankNumber, RunReplayService, runPath, withinKeep } from '../src/online/ranking/runReplays';
import { lbPath } from '../src/online/ranking/submitQueue';
import { encodeTopGhost } from '../src/online/ranking/topGhost';
import { wrapPi } from '../src/physics/math2d';

const META = { courseId: bayside.id, courseVersion: bayside.version };
const BOARD = courseBoardKey(bayside);
const M = 'survival' as const;

/** HDAG base64 of a `sec` s PB ghost (what SaveStore keeps): a 300 m circle at 40 m/s. */
function pbData(sec: number, meta = META): string {
  const rec = new GhostRecorder();
  const p: GhostSample = createGhostSample();
  for (let k = 0; k <= sec * 120; k++) {
    const t = k / 120;
    const a = (40 * t) / 300;
    p.x = 300 * Math.sin(a);
    p.z = 300 - 300 * Math.cos(a);
    p.y = 10;
    p.heading = wrapPi(a);
    p.sU = 40 * t;
    p.flags = 1;
    rec.step(p);
  }
  return rec.encode(meta);
}

/** HDAZ of a `sec` s run (what /v1/runs keeps). */
const hdaz = (sec: number, meta = META): string => encodeTopGhost(GhostPlayer.decode(pbData(sec, meta), meta)!)!;

type Lb = Record<string, Record<string, unknown>>;

/** Boards config + lb entries on BOARD / survival (uid → timeMs or a full entry). */
function seeded(entries: Record<string, number | Record<string, unknown>>, runs: Record<string, unknown> = {}): MemoryDb {
  const db = new MemoryDb();
  const lb: Lb = {};
  for (const [uid, v] of Object.entries(entries)) {
    lb[uid] = typeof v === 'number' ? { name: uid.toUpperCase(), timeMs: v, at: 1, appVersion: 'dev' } : { name: uid.toUpperCase(), at: 1, appVersion: 'dev', ...v };
  }
  db.root = { v1: { config: { boards: boardConfigs(COURSES) }, lb: { [BOARD]: { [M]: lb } }, runs: { [BOARD]: { [M]: runs } } } };
  return db;
}

function player(db: MemoryDb, uid: string, now: () => number = Date.now) {
  const b = new MemoryBackend({ uid, db, rules: LB_RULES, readRules: LB_READ_RULES, now });
  const online = new OnlineService({ load: async () => b });
  const store = new OnlineStore(null);
  store.mutate((d) => (d.name = uid.toUpperCase()));
  let t = 0;
  const clock = { now: () => t, advance: (ms: number) => (t += ms) };
  return { b, online, store, clock, svc: new RunReplayService(online, store, () => {}, clock.now) };
}

const tree = (db: MemoryDb) => db.root.v1 as { lb: Record<string, Record<string, Lb>>; runs?: Record<string, Record<string, Record<string, Record<string, unknown>>>> };
const runRec = (timeMs: number, extra: Record<string, unknown> = {}) => ({ timeMs, at: SERVER_TIMESTAMP, fmt: 'HDAZ1', data: hdaz(2), ...extra });

describe('/v1/runs + lb rp / sk rules (database.rules.json mirror)', () => {
  it('own run with the own lb time: one atomic write of runs + rp + sk', async () => {
    const db = seeded({ me: 40_000, a: 50_000 });
    const { b, online } = player(db, 'me');
    await online.connect();
    const r = await b.update('/v1', { [`runs/${BOARD}/${M}/me`]: runRec(40_000, { skin: 'panda' }), [`lb/${BOARD}/${M}/me/rp`]: 40_000, [`lb/${BOARD}/${M}/me/sk`]: 'panda' });
    expect(r.ok).toBe(true);
    expect(tree(db).lb[BOARD][M].me).toMatchObject({ timeMs: 40_000, rp: 40_000, sk: 'panda' });
    expect(tree(db).runs![BOARD][M].me).toMatchObject({ timeMs: 40_000, fmt: 'HDAZ1', skin: 'panda' });
  });

  it('rejects: another uid, a time that is not the own lb time, bad data / fmt / skin / extra keys, rp ≠ timeMs', async () => {
    const db = seeded({ me: 40_000, a: 50_000 });
    const { b, online } = player(db, 'me');
    await online.connect();
    const p = runPath(BOARD, M, 'me');
    const denied = { ok: false, reason: 'denied' };
    expect(await b.set(runPath(BOARD, M, 'a'), runRec(50_000))).toEqual(denied);
    expect(await b.set(p, runRec(41_000))).toEqual(denied);
    expect(await b.set(p, runRec(40_000, { data: 'x'.repeat(15) }))).toEqual(denied);
    expect(await b.set(p, runRec(40_000, { data: 'x'.repeat(RUNS.MAX_CHARS + 1) }))).toEqual(denied);
    expect(await b.set(p, runRec(40_000, { fmt: 'HDAZ9' }))).toEqual(denied);
    expect(await b.set(p, runRec(40_000, { skin: 'Bad Skin!' }))).toEqual(denied);
    expect(await b.set(p, runRec(40_000, { extra: 1 }))).toEqual(denied);
    expect(await b.set(runPath(BOARD, 'race' as typeof M, 'me'), runRec(40_000))).toEqual(denied);
    expect(await b.update('/v1', { [`lb/${BOARD}/${M}/me/rp`]: 39_000 })).toEqual(denied);
    expect(await b.update('/v1', { [`lb/${BOARD}/${M}/me/sk`]: 'NO' })).toEqual(denied);
    expect(await b.update('/v1', { [`lb/${BOARD}/${M}/a/rp`]: 50_000 })).toEqual(denied);
    expect((await b.set(p, runRec(40_000, { data: 'x'.repeat(RUNS.MAX_CHARS) }))).ok).toBe(true);
  });

  it('overwrite only faster, or the same time ≥ 60 s later; the owner may delete', async () => {
    let now = 1_000_000;
    const db = seeded({ me: 40_000 });
    const { b, online } = player(db, 'me', () => now);
    await online.connect();
    const p = runPath(BOARD, M, 'me');
    expect((await b.set(p, runRec(40_000))).ok).toBe(true);
    now += 30_000;
    expect(await b.set(p, runRec(40_000))).toEqual({ ok: false, reason: 'denied' });
    now += RUNS.RESEND_MIN;
    expect((await b.set(p, runRec(40_000))).ok).toBe(true);
    // a faster lb record (15 s later), then its run right away
    now += 20_000;
    expect((await b.set(lbPath(BOARD, M, 'me'), { name: 'ME', timeMs: 39_000, at: SERVER_TIMESTAMP, appVersion: 'dev' })).ok).toBe(true);
    expect((await b.set(p, runRec(39_000))).ok).toBe(true);
    expect((await b.remove(p)).ok).toBe(true);
    expect(tree(db).runs?.[BOARD]?.[M]?.me).toBeUndefined();
  });

  it('old-style lb writes (no rp / sk) still pass; a new record set drops rp', async () => {
    let now = 1_000_000;
    const db = seeded({ me: { timeMs: 40_000, rp: 40_000, sk: 'hearse' } });
    const { b, online } = player(db, 'me', () => now);
    await online.connect();
    now += 20_000;
    expect((await b.set(lbPath(BOARD, M, 'me'), { name: 'ME', timeMs: 39_500, at: SERVER_TIMESTAMP, appVersion: 'old' })).ok).toBe(true);
    expect(tree(db).lb[BOARD][M].me.rp).toBeUndefined();
    // a rename (update of name only) keeps rp
    db.root = seeded({ me: { timeMs: 40_000, rp: 40_000 } }).root;
    expect((await b.update(lbPath(BOARD, M, 'me'), { name: 'NEW' })).ok).toBe(true);
    expect(tree(db).lb[BOARD][M].me).toMatchObject({ name: 'NEW', rp: 40_000 });
  });

  it('reads: one run at a time only (never a whole board / mode)', async () => {
    const db = seeded({ a: 50_000 }, { a: { timeMs: 50_000, at: 1, fmt: 'HDAZ1', data: hdaz(2) } });
    const { b, online } = player(db, 'me');
    await online.connect();
    expect(await b.get(`/v1/runs/${BOARD}/${M}`)).toEqual({ ok: false, reason: 'denied' });
    expect(await b.get(`/v1/runs/${BOARD}`)).toEqual({ ok: false, reason: 'denied' });
    expect(await b.get('/v1/runs')).toEqual({ ok: false, reason: 'denied' });
    expect(await b.queryOrdered(`/v1/runs/${BOARD}/${M}`, 'timeMs', { limitFirst: 50 })).toEqual({ ok: false, reason: 'denied' });
    const one = await b.get<{ timeMs: number }>(runPath(BOARD, M, 'a'));
    expect(one.ok && one.value?.timeMs).toBe(50_000);
    // the ranking list itself is still readable per mode
    expect((await b.queryOrdered(`/v1/lb/${BOARD}/${M}`, 'timeMs', { limitFirst: 50 })).ok).toBe(true);
  });

  it('database.rules.json: runs readable per uid only, the same limits as the mirror, lb rp / sk', () => {
    const rules = JSON.parse(readFileSync(new URL('../database.rules.json', import.meta.url), 'utf8'));
    const runs = rules.rules.v1.runs;
    expect(runs['.read']).toBeUndefined();
    expect(runs.$board['.read']).toBeUndefined();
    expect(runs.$board.$mode['.read']).toBeUndefined();
    const u = runs.$board.$mode.$uid;
    expect(u['.read']).toBe(true);
    expect(u['.write']).toContain('auth.uid === $uid');
    expect(u['.write']).toContain("child('lb/' + $board + '/' + $mode + '/' + $uid + '/timeMs')");
    expect(u['.write']).toContain(`>= ${RUNS.RESEND_MIN}`);
    expect(u['.write']).toContain('!newData.exists()');
    expect(u.data['.validate']).toContain(`length <= ${RUNS.MAX_CHARS}`);
    expect(u.fmt['.validate']).toContain(RUNS.FORMAT);
    expect(u.$other['.validate']).toBe(false);
    const lb = rules.rules.v1.lb.$board.$mode.$uid;
    expect(lb.rp['.validate']).toContain("newData.parent().child('timeMs').val()");
    expect(lb.sk['.validate']).toContain('matches');
    expect(lb.$other['.validate']).toBe(false);
  });
});

describe('rank gates', () => {
  it('within KEEP_TOP_N / beyond it (1000+ included)', () => {
    expect(rankNumber('12')).toBe(12);
    expect(rankNumber('1000+')).toBeNull();
    expect(withinKeep('1')).toBe(true);
    expect(withinKeep(String(RUNS.KEEP_TOP_N))).toBe(true);
    expect(withinKeep(String(RUNS.KEEP_TOP_N + 1))).toBe(false);
    expect(withinKeep('1000+')).toBe(false);
    expect(withinKeep(null)).toBe(false);
    expect(beyondKeep(String(RUNS.KEEP_TOP_N))).toBe(false);
    expect(beyondKeep(String(RUNS.KEEP_TOP_N + RUNS.DROP_MARGIN + 1))).toBe(true);
    expect(beyondKeep('1000+')).toBe(true);
    expect(beyondKeep(null)).toBe(false);
  });
});

describe('RunReplayService.offer (upload)', () => {
  it('own record in the top: runs + rp (+ sk) written; a second offer skips', async () => {
    const db = seeded({ me: 40_000, a: 50_000 });
    const { svc } = player(db, 'me');
    const args = { board: BOARD, mode: M, timeMs: 40_000, rank: '1', pbGhost: pbData(40), skin: 'hearse' as const, meta: META };
    expect(await svc.offer(args)).toBe('sent');
    expect(tree(db).lb[BOARD][M].me).toMatchObject({ rp: 40_000, sk: 'hearse' });
    const run = tree(db).runs![BOARD][M].me as { timeMs: number; fmt: string; skin: string; data: string };
    expect(run).toMatchObject({ timeMs: 40_000, fmt: RUNS.FORMAT, skin: 'hearse' });
    expect(run.data.length).toBeLessThanOrEqual(RUNS.MAX_CHARS);
    expect(await svc.offer(args)).toBe('skip');
  });

  it('the lb skin (sent with the record) wins over the local guess', async () => {
    const db = seeded({ me: { timeMs: 40_000, sk: 'panda' } });
    const { svc } = player(db, 'me');
    expect(await svc.offer({ board: BOARD, mode: M, timeMs: 40_000, rank: '1', pbGhost: pbData(40), skin: 'default', meta: META })).toBe('sent');
    expect(tree(db).runs![BOARD][M].me).toMatchObject({ skin: 'panda' });
  });

  it('skips: out of the top, room race, another run, not the lb time, no name / no ghost; offline fails quietly', async () => {
    const db = seeded({ me: 40_000 });
    const { svc, store } = player(db, 'me');
    const base = { board: BOARD, mode: M, timeMs: 40_000, rank: '3', pbGhost: pbData(40), skin: null, meta: META };
    expect(await svc.offer({ ...base, rank: String(RUNS.KEEP_TOP_N + 1) })).toBe('skip');
    expect(await svc.offer({ ...base, rank: '1000+' })).toBe('skip');
    expect(await svc.offer({ ...base, rank: null })).toBe('skip');
    expect(await svc.offer({ ...base, mp: true })).toBe('skip');
    expect(await svc.offer({ ...base, pbGhost: pbData(35) })).toBe('skip'); // the local PB is another run
    expect(await svc.offer({ ...base, timeMs: 41_000, pbGhost: pbData(41) })).toBe('skip'); // lb says 40 s
    expect(await svc.offer({ ...base, pbGhost: null })).toBe('skip');
    expect(await svc.offer({ ...base, meta: { courseId: midtown.id, courseVersion: midtown.version } })).toBe('skip');
    store.mutate((d) => (d.name = null));
    expect(await svc.offer(base)).toBe('skip');
    expect(tree(db).runs?.[BOARD]?.[M]?.me).toBeUndefined();
    const off = new RunReplayService(new OnlineService({ load: async () => Promise.reject(new Error('no firebase')) }), (() => {
      const s = new OnlineStore(null);
      s.mutate((d) => (d.name = 'ME'));
      return s;
    })());
    expect(await off.offer(base)).toBe('failed');
    const disabled = new RunReplayService(new OnlineService({ load: null }), new OnlineStore(null));
    expect(await disabled.offer(base)).toBe('skip');
  });
});

describe('RunReplayService.fetch (one run, memory cache)', () => {
  const withRuns = (n: number) => {
    const entries: Record<string, Record<string, unknown>> = {};
    const runs: Record<string, unknown> = {};
    for (let i = 0; i < n; i++) {
      const uid = `p${i}`;
      entries[uid] = { timeMs: 40_000 + i * 1000, rp: 40_000 + i * 1000, sk: 'panda' };
      runs[uid] = { timeMs: 40_000 + i * 1000, at: 1, fmt: 'HDAZ1', data: hdaz(2), skin: 'panda' };
    }
    return seeded(entries, runs);
  };

  it('decodes the run with its skin; a cache hit reads nothing', async () => {
    const { svc, b } = player(withRuns(1), 'me');
    const r = await svc.fetch(BOARD, M, 'p0', 40_000, META);
    expect(r.ok && r.run.skin).toBe('panda');
    expect(r.ok && Math.abs(r.run.player.duration - 2)).toBeLessThanOrEqual(1 / TOP_GHOST.RATE);
    const gets = b.calls.get;
    expect((await svc.fetch(BOARD, M, 'p0', 40_000, META)).ok).toBe(true);
    expect(b.calls.get).toBe(gets);
    expect(svc.has(BOARD, M, 'p0', 40_000)).toBe(true);
    expect(svc.has(BOARD, M, 'p0', 39_000)).toBe(false); // another time = another key
  });

  it('two quick presses share one read', async () => {
    const { svc, b } = player(withRuns(1), 'me');
    const [x, y] = await Promise.all([svc.fetch(BOARD, M, 'p0', 40_000, META), svc.fetch(BOARD, M, 'p0', 40_000, META)]);
    expect(x.ok && y.ok).toBe(true);
    expect(b.calls.get).toBe(1);
  });

  it(`LRU: the ${RUNS.CACHE_MAX + 1}th run drops the least recently used`, async () => {
    const { svc } = player(withRuns(RUNS.CACHE_MAX + 1), 'me');
    for (let i = 0; i < RUNS.CACHE_MAX; i++) await svc.fetch(BOARD, M, `p${i}`, 40_000 + i * 1000, META);
    await svc.fetch(BOARD, M, 'p0', 40_000, META); // p0 used again → p1 is the oldest
    await svc.fetch(BOARD, M, `p${RUNS.CACHE_MAX}`, 40_000 + RUNS.CACHE_MAX * 1000, META);
    expect(svc.cacheSize).toBe(RUNS.CACHE_MAX);
    expect(svc.has(BOARD, M, 'p0', 40_000)).toBe(true);
    expect(svc.has(BOARD, M, 'p1', 41_000)).toBe(false);
  });

  it('none / stale / broken; a miss is not asked again within FAIL_TTL', async () => {
    const db = seeded(
      { a: { timeMs: 40_000, rp: 40_000 }, s: { timeMs: 39_000, rp: 39_000 }, x: { timeMs: 41_000, rp: 41_000 } },
      { s: { timeMs: 45_000, at: 1, fmt: 'HDAZ1', data: hdaz(2) }, x: { timeMs: 41_000, at: 1, fmt: 'HDAZ1', data: 'not-a-ghost-at-all' } },
    );
    const { svc, b, clock } = player(db, 'me');
    expect(await svc.fetch(BOARD, M, 'a', 40_000, META)).toEqual({ ok: false, reason: 'none' });
    expect(await svc.fetch(BOARD, M, 's', 39_000, META)).toEqual({ ok: false, reason: 'stale' });
    expect(await svc.fetch(BOARD, M, 'x', 41_000, META)).toEqual({ ok: false, reason: 'broken' });
    const gets = b.calls.get;
    expect(await svc.fetch(BOARD, M, 'a', 40_000, META)).toEqual({ ok: false, reason: 'none' });
    expect(b.calls.get).toBe(gets);
    // stored meanwhile; after FAIL_TTL it is read again
    tree(db).runs![BOARD][M].a = { timeMs: 40_000, at: 1, fmt: 'HDAZ1', data: hdaz(2) };
    clock.advance(RUNS.FAIL_TTL);
    expect((await svc.fetch(BOARD, M, 'a', 40_000, META)).ok).toBe(true);
  });

  it('another course / version: broken (never shown on the wrong course)', () => {
    const data = hdaz(2);
    expect(parseRun({ timeMs: 1, at: 1, fmt: 'HDAZ1', data }, 'a', 1, META).ok).toBe(true);
    expect(parseRun({ timeMs: 1, at: 1, fmt: 'HDAZ1', data }, 'a', 1, { courseId: midtown.id, courseVersion: midtown.version })).toEqual({ ok: false, reason: 'broken' });
    expect(parseRun({ timeMs: 1, at: 1, fmt: 'HDAZ1', data }, 'a', 1, { ...META, courseVersion: META.courseVersion + 1 })).toEqual({ ok: false, reason: 'broken' });
    expect(parseRun(null, 'a', 1, META)).toEqual({ ok: false, reason: 'none' });
    expect(parseRun({ timeMs: 1, at: 1, fmt: 'HDAZ1', data, skin: 'unknown' }, 'a', 1, META)).toMatchObject({ ok: true, run: { skin: null } });
  });

  it('offline: a reason, never a throw; the offline miss is asked again right away', async () => {
    const db = withRuns(1);
    const { svc, b, online } = player(db, 'me');
    await online.connect();
    b.setConnected(false);
    const r = await svc.fetch(BOARD, M, 'p0', 40_000, META);
    expect(r.ok).toBe(false);
    expect(['offline', 'timeout']).toContain(!r.ok && r.reason);
    const disabled = new RunReplayService(new OnlineService({ load: null }), new OnlineStore(null));
    expect(await disabled.fetch(BOARD, M, 'p0', 40_000, META)).toEqual({ ok: false, reason: 'disabled' });
  });
});

describe('RunReplayService removeOwn / maintain (backfill, out-of-top clean-up)', () => {
  const view = (rows: BoardView['rows'], myRank: string | null, myHasRun: boolean): BoardView => ({ rows, myRank, myBestMs: 40_000, myHasRun, fetchedAt: 0 });
  const row = (over: Partial<BoardView['rows'][number]>) => ({ uid: 'me', name: 'ME', timeMs: 40_000, at: 1, rank: 3, me: true, hasRun: false, skin: null, ...over });

  it('removeOwn: the run and the lb flag go, the record stays', async () => {
    const db = seeded({ me: { timeMs: 40_000, rp: 40_000 } }, { me: { timeMs: 40_000, at: 1, fmt: 'HDAZ1', data: hdaz(2) } });
    const { svc } = player(db, 'me');
    expect(await svc.removeOwn(BOARD, M)).toBe('removed');
    expect(tree(db).runs?.[BOARD]?.[M]?.me).toBeUndefined();
    expect(tree(db).lb[BOARD][M].me).toMatchObject({ timeMs: 40_000 });
    expect(tree(db).lb[BOARD][M].me.rp).toBeUndefined();
  });

  it('backfill: an own top record without run uploads the matching local PB once per session', async () => {
    const db = seeded({ me: 40_000 });
    const { svc, online } = player(db, 'me');
    await online.connect(); // maintain runs after a ranking read (connected)
    const local = () => ({ pbGhost: pbData(40), skin: 'panda' as const });
    expect(await svc.maintain(BOARD, M, view([row({})], '3', false), local, META)).toBe('sent');
    expect(tree(db).lb[BOARD][M].me).toMatchObject({ rp: 40_000, sk: 'panda' });
    expect(await svc.maintain(BOARD, M, view([row({})], '3', false), local, META)).toBe('skip');
    // no local run of that record (another device / cleared data): stays grey
    const db2 = seeded({ me: 40_000 });
    const p2 = player(db2, 'me');
    await p2.online.connect();
    expect(await p2.svc.maintain(BOARD, M, view([row({})], '3', false), () => ({ pbGhost: null, skin: null }), META)).toBe('skip');
    expect(tree(db2).lb[BOARD][M].me.rp).toBeUndefined();
  });

  it('out of the top with a stored run: removed; in the top with one: nothing', async () => {
    const db = seeded({ me: { timeMs: 40_000, rp: 40_000 } }, { me: { timeMs: 40_000, at: 1, fmt: 'HDAZ1', data: hdaz(2) } });
    const { svc, online } = player(db, 'me');
    await online.connect();
    const local = () => ({ pbGhost: pbData(40), skin: null });
    expect(await svc.maintain(BOARD, M, view([row({ hasRun: true })], '3', true), local, META)).toBe('skip');
    expect(await svc.maintain(BOARD, M, view([], String(RUNS.KEEP_TOP_N + RUNS.DROP_MARGIN + 1), true), local, META)).toBe('removed');
    expect(tree(db).runs?.[BOARD]?.[M]?.me).toBeUndefined();
  });
});

describe('ranking rows: replay flag and skin (old records stay grey)', () => {
  it('hasRun only when rp === timeMs; skin only for a known id', () => {
    const rows = rankRows(
      [
        ['a', { name: 'A', timeMs: 40_000, at: 1, rp: 40_000, sk: 'panda' }],
        ['b', { name: 'B', timeMs: 41_000, at: 1 }], // an old record
        ['c', { name: 'C', timeMs: 42_000, at: 1, rp: 45_000, sk: 'nope' }], // rp of an older run
        ['d', { name: 'a', timeMs: 43_000, at: 1, rp: 43_000 }], // same name as A (dedupe keeps A)
      ],
      null,
    );
    expect(rows.map((r) => [r.name, r.hasRun, r.skin])).toEqual([
      ['A', true, 'panda'],
      ['B', false, null],
      ['C', false, null],
    ]);
  });

  it('RankingClient: rows carry the flag; myHasRun for the own entry outside the top', async () => {
    const entries: Record<string, number | Record<string, unknown>> = {};
    for (let i = 0; i < 60; i++) entries[`p${String(i).padStart(2, '0')}`] = { timeMs: 30_000 + i * 100, ...(i % 2 ? {} : { rp: 30_000 + i * 100 }) };
    entries.me = { timeMs: 50_000, rp: 50_000 };
    const db = seeded(entries);
    const { online, store } = player(db, 'me');
    store.mutate((d) => ((d.onlineBest[BOARD] ??= {})[M] = 50_000));
    const c = new RankingClient(online, store);
    const r = await c.board(BOARD, M, true);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.view.rows[0].hasRun).toBe(true);
    expect(r.view.rows[1].hasRun).toBe(false);
    expect(r.view.rows.some((x) => x.me)).toBe(false);
    expect(r.view.myRank).toBe('61');
    expect(r.view.myHasRun).toBe(true);
    expect(beyondKeep(r.view.myRank)).toBe(true);
  });
});

describe('the record carries its skin (lb sk)', () => {
  it('RESULT → queue → lb entry with sk; the pending skin survives a reload', async () => {
    const db = seeded({ a: 50_000 });
    const { online, store } = player(db, 'me');
    const svc = new RankingService(online, store, COURSES, 'test');
    const sec = sectorDistances(bayside);
    const total = sec.reduce((x, y) => x + y, 0);
    let acc = 0;
    const splitsMs = sec.map((d) => Math.round(((acc += d) / total) * 45_000));
    splitsMs[splitsMs.length - 1] = 45_000;
    await svc.onRunFinished({ course: bayside, mode: M, outcome: 'goal', timeMs: 45_000, splitsMs, input: 'kb', skin: 'hearse' }, NO_FLAGS, () => {});
    expect(tree(db).lb[BOARD][M].me).toMatchObject({ timeMs: 45_000, sk: 'hearse' });
    expect(tree(db).lb[BOARD][M].me.rp).toBeUndefined(); // the run comes with the upload
    const mem: Record<string, string> = {};
    const storage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => void (mem[k] = v), removeItem: (k: string) => void delete mem[k] };
    const s1 = new OnlineStore(storage);
    s1.mutate((d) => ((d.pending[BOARD] ??= {})[M] = { timeMs: 1, splitsMs: [1], appVersion: 'x', input: 'kb', mp: false, skin: 'panda' }));
    expect(new OnlineStore(storage).get().pending[BOARD]?.[M]?.skin).toBe('panda');
  });
});

describe('?online=mock (v1.9 runs)', () => {
  it('top rows have runs (one read each), every 4th row is an old record; boards are not readable whole', async () => {
    const b = createMockBackend(COURSES);
    const v1 = b.db.root.v1 as { lb: Record<string, Record<string, Lb>>; runs: Record<string, Record<string, Record<string, { timeMs: number; skin: string }>>> };
    for (const c of COURSES) {
      const key = courseBoardKey(c);
      for (const mode of GAME_MODES) {
        const sorted = Object.entries(v1.lb[key][mode]).sort(([, x], [, y]) => (x.timeMs as number) - (y.timeMs as number));
        expect(sorted[0][1].rp).toBe(sorted[0][1].timeMs);
        expect(sorted[3][1].rp).toBeUndefined(); // old record
        expect(sorted[3][1].sk).toBeUndefined();
        const [uid, e] = sorted[0];
        expect(v1.runs[key][mode][uid]).toMatchObject({ timeMs: e.timeMs, skin: e.sk });
      }
    }
    await b.init();
    expect(await b.get(`/v1/runs/${BOARD}/${M}`)).toEqual({ ok: false, reason: 'denied' });
  });
});
