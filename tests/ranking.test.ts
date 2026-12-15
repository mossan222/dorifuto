import { describe, expect, it } from 'vitest';
import { RANK } from '../src/config/online';
import { COURSES } from '../src/courses';
import { bayside } from '../src/courses/bayside';
import { midtown } from '../src/courses/midtown';
import { skyline } from '../src/courses/skyline';
import { LB_RULES, MemoryBackend, MemoryDb } from '../src/online/backend/MemoryBackend';
import { OnlineService } from '../src/online/OnlineService';
import { OnlineStore } from '../src/online/OnlineStore';
import {
  boardConfig,
  boardConfigs,
  boardKey,
  courseBoardKey,
  measuredDistance,
  parseBoardKey,
  sectorDistances,
} from '../src/online/ranking/boardKey';
import { NO_FLAGS, rankEligible, rankFlagsFromParams, type RankFlags } from '../src/online/ranking/eligibility';
import { RankingClient, RankingService, rankLabel, rankRows, type ResultOnlineView } from '../src/online/ranking/Ranking';
import { validateRun } from '../src/online/ranking/validate';
import { Track } from '../src/physics/track/Track';

describe('boardKey (SPEC 15.5)', () => {
  it('"<courseId>_v<version>" and back', () => {
    expect(boardKey('midtown', 2)).toBe('midtown_v2');
    expect(courseBoardKey(bayside)).toBe(`bayside_v${bayside.version}`);
    expect(parseBoardKey('my_course_v12')).toEqual({ courseId: 'my_course', courseVersion: 12 });
    expect(parseBoardKey('nope')).toBeNull();
  });

  it('a version bump is a different board', () => {
    expect(boardKey('midtown', 2)).not.toBe(boardKey('midtown', 3));
  });
});

describe('board config from the course data (SPEC 15.6)', () => {
  it('matches the SPEC table', () => {
    expect(boardConfigs(COURSES)).toEqual({
      bayside_v2: { minMs: 38153, maxMs: 120000, enabled: true },
      midtown_v3: { minMs: 28657, maxMs: 90000, enabled: true },
      skyline_v3: { minMs: 42461, maxMs: 120000, enabled: true },
      moonridge_v1: { minMs: 39984, maxMs: 120000, enabled: true }, // SPEC_TOUGE_COURSE 4.3: 2599 m / 65 m/s
    });
  });

  it('minMs = floor(distance / RANK_MAX_AVG_SPEED), distance agrees with the built track', () => {
    for (const c of COURSES) {
      const d = measuredDistance(c);
      expect(boardConfig(c).minMs).toBe(Math.floor((d / RANK.RANK_MAX_AVG_SPEED) * 1000));
      expect(boardConfig(c).maxMs).toBe(c.timeLimit * 1000);
      const t = Track.fromSource(c);
      const goal = c.type === 'lap' ? c.startS + t.length : (c.goalS as number);
      expect(Math.abs(goal - c.startS - d)).toBeLessThan(0.1);
      const sec = sectorDistances(c);
      expect(sec).toHaveLength(c.checkpoints.length + 1);
      expect(sec.reduce((a, b) => a + b, 0)).toBeCloseTo(d, 6);
    }
    expect(measuredDistance(bayside)).toBe(2480);
    expect(measuredDistance(skyline)).toBe(2760); // v3: goal 2790
    expect(measuredDistance(midtown)).toBeCloseTo(1862.8, 0);
  });
});

describe('rankEligible (SPEC 15.6)', () => {
  const goal = { outcome: 'goal' as const, courseVersion: 2 };

  it('goal on the board version without flags', () => {
    expect(rankEligible(goal, 2, NO_FLAGS)).toEqual({ ok: true });
  });

  it('DNF / crash / course-out and a version mismatch are out', () => {
    for (const outcome of ['dnf', 'crash', 'courseOut'] as const) expect(rankEligible({ outcome, courseVersion: 2 }, 2, NO_FLAGS).ok).toBe(false);
    expect(rankEligible(goal, 3, NO_FLAGS)).toEqual({ ok: false, reason: 'コースの版が違う' });
  });

  it('every flag makes the run unranked with a reason', () => {
    for (const k of Object.keys(NO_FLAGS) as Array<keyof RankFlags>) {
      const r = rankEligible(goal, 2, { ...NO_FLAGS, [k]: true });
      expect(r.ok, k).toBe(false);
      if (!r.ok) expect(r.reason.length).toBeGreaterThan(0);
    }
    expect(rankEligible(goal, 2, { ...NO_FLAGS, seed: true })).toEqual({ ok: false, reason: '?seed 指定' });
  });

  it('URL flags', () => {
    const f = (q: string) => rankFlagsFromParams(new URLSearchParams(q));
    expect(f('')).toEqual(NO_FLAGS);
    // look / input / mode only: still ranked
    expect(f('city=0&ghost=0&touch=1&mode=timeattack&course=2')).toEqual(NO_FLAGS);
    expect(f('debug=1').debug).toBe(true);
    expect(f('bot=1').bot).toBe(true);
    expect(f('nodamage=1').noDamage).toBe(true);
    expect(f('traffic=0').trafficOff).toBe(true);
    expect(f('traffic=1').trafficOff).toBe(false);
    expect(f('seed=42').seed).toBe(true);
    expect(f('seed=').seed).toBe(false); // ignored by main.ts too
    for (const v of ['0', '1', 'snake', 'trio']) expect(f(`bosozoku=${v}`).bosozoku).toBe(true);
    for (const q of ['jump=100', 'hazard=300', 'jumpgap=2360']) expect(f(q).debugCourse).toBe(true);
  });
});

describe('validateRun (SPEC 15.6)', () => {
  const board = { minMs: 10_000, maxMs: 60_000 };
  const sectors = [650, 650]; // 10 000 ms each at 65 m/s

  it('accepts a plausible run', () => {
    expect(validateRun({ timeMs: 30_000, splitsMs: [15_000, 30_000] }, board, sectors)).toEqual({ ok: true });
  });

  it('range: minMs ≤ t ≤ maxMs, integer', () => {
    expect(validateRun({ timeMs: 9_999, splitsMs: [5_000, 9_999] }, board, sectors).ok).toBe(false);
    expect(validateRun({ timeMs: 60_001, splitsMs: [30_000, 60_001] }, board, sectors).ok).toBe(false);
    expect(validateRun({ timeMs: 30_000.5, splitsMs: [15_000, 30_000.5] }, board, sectors).ok).toBe(false);
  });

  it('splits: one per sector, strictly increasing, last = timeMs', () => {
    expect(validateRun({ timeMs: 30_000, splitsMs: [30_000] }, board, sectors)).toEqual({ ok: false, reason: 'splits' });
    expect(validateRun({ timeMs: 30_000, splitsMs: [15_000, 29_999] }, board, sectors)).toEqual({ ok: false, reason: 'splits' });
    expect(validateRun({ timeMs: 30_000, splitsMs: [30_000, 30_000] }, board, sectors)).toEqual({ ok: false, reason: 'splits' });
  });

  it('sector speed: each sector ≥ distance / RANK_MAX_AVG_SPEED', () => {
    expect(validateRun({ timeMs: 30_000, splitsMs: [9_999, 30_000] }, board, sectors)).toEqual({ ok: false, reason: 'sector' });
    expect(validateRun({ timeMs: 30_000, splitsMs: [20_001, 30_000] }, board, sectors)).toEqual({ ok: false, reason: 'sector' });
    expect(validateRun({ timeMs: 20_000, splitsMs: [10_000, 20_000] }, board, sectors).ok).toBe(true);
  });

  it('a real course: bayside at 50 m/s passes, 70 m/s does not', () => {
    const sec = sectorDistances(bayside);
    const run = (v: number) => {
      let acc = 0;
      const splitsMs = sec.map((d) => (acc += Math.round((d / v) * 1000)));
      return { timeMs: splitsMs[splitsMs.length - 1], splitsMs };
    };
    expect(validateRun(run(50), boardConfig(bayside), sec).ok).toBe(true);
    expect(validateRun(run(70), boardConfig(bayside), sec).ok).toBe(false);
  });
});

describe('rank computation (SPEC 15.5 / 15.7)', () => {
  it('ties share the rank (1, 2, 2, 4), shown by `at`', () => {
    const rows = rankRows(
      [
        ['d', { name: 'D', timeMs: 50_000, at: 1 }],
        ['b2', { name: 'B2', timeMs: 45_000, at: 20 }],
        ['a', { name: 'A', timeMs: 44_000, at: 5 }],
        ['b1', { name: 'B1', timeMs: 45_000, at: 10 }],
      ],
      'b2',
    );
    expect(rows.map((r) => [r.uid, r.rank, r.me])).toEqual([
      ['a', 1, false],
      ['b1', 2, false],
      ['b2', 2, true],
      ['d', 4, false],
    ]);
  });

  it('same name (trim / case-insensitive): only the best row, ranks renumbered', () => {
    const rows = rankRows(
      [
        ['pc', { name: 'Taro', timeMs: 47_000, at: 1 }],
        ['x', { name: 'X', timeMs: 46_000, at: 1 }],
        ['sp', { name: '  taro ', timeMs: 45_000, at: 2 }],
        ['tab', { name: 'TARO', timeMs: 49_000, at: 3 }],
        ['y', { name: 'Y', timeMs: 48_000, at: 1 }],
        ['n1', { timeMs: 50_000, at: 1 }],
        ['n2', { name: '  ', timeMs: 51_000, at: 1 }],
      ],
      null,
    );
    expect(rows.map((r) => [r.uid, r.rank])).toEqual([
      ['sp', 1],
      ['x', 2],
      ['y', 3],
      ['n1', 4], // nameless rows are never merged
      ['n2', 5],
    ]);
  });

  it('own uid behind a faster same-name record: the kept row is me', () => {
    const rows = rankRows(
      [
        ['other', { name: 'A', timeMs: 44_000, at: 1 }],
        ['phone', { name: 'me', timeMs: 45_000, at: 1 }],
        ['pc', { name: 'ME', timeMs: 46_000, at: 1 }],
      ],
      'pc',
    );
    expect(rows.map((r) => [r.uid, r.rank, r.me])).toEqual([
      ['other', 1, false],
      ['phone', 2, true],
    ]);
    // own uid not in the list at all: matched by the own name
    const byName = rankRows([['phone', { name: 'Me ', timeMs: 45_000, at: 1 }]], 'pc', ' me');
    expect(byName[0].me).toBe(true);
    expect(rankRows([['phone', { name: 'Me', timeMs: 45_000, at: 1 }]], 'pc', 'You')[0].me).toBe(false);
  });

  it('outside the top: faster count + 1, capped at 1000+', () => {
    expect(rankLabel(0)).toBe('1');
    expect(rankLabel(22)).toBe('23');
    expect(rankLabel(999)).toBe('1000');
    expect(rankLabel(1000)).toBe('1000+');
  });
});

/** Boards config + n other players on bayside_v2 / survival. */
function seededDb(n: number, timeOf: (i: number) => number): MemoryDb {
  const db = new MemoryDb();
  const entries: Record<string, unknown> = {};
  for (let i = 0; i < n; i++) entries[`p${String(i).padStart(3, '0')}`] = { name: `P${i}`, timeMs: timeOf(i), at: 1000 + i, appVersion: 'dev' };
  db.root = { v1: { config: { boards: boardConfigs(COURSES) }, lb: { bayside_v2: { survival: entries } } } };
  return db;
}

function client(db: MemoryDb, uid: string, now?: () => number) {
  const b = new MemoryBackend({ uid, db, rules: LB_RULES, now });
  const online = new OnlineService({ load: async () => b });
  const store = new OnlineStore(null);
  store.mutate((d) => (d.name = uid.toUpperCase()));
  return { b, online, store, ranking: new RankingService(online, store, COURSES, 'v0.1.0 (test)') };
}

function splitsFor(timeMs: number): number[] {
  const sec = sectorDistances(bayside);
  const total = sec.reduce((a, b) => a + b, 0);
  let acc = 0;
  const out = sec.map((d) => (acc += d) && Math.round((acc / total) * timeMs));
  out[out.length - 1] = timeMs;
  return out;
}

const run = (timeMs: number) => ({
  course: bayside,
  mode: 'survival' as const,
  outcome: 'goal' as const,
  timeMs,
  splitsMs: splitsFor(timeMs),
  input: 'kb' as const,
});

async function finish(svc: RankingService, timeMs: number, flags: RankFlags = NO_FLAGS): Promise<ResultOnlineView[]> {
  const views: ResultOnlineView[] = [];
  await svc.onRunFinished(run(timeMs), flags, (v) => views.push(v));
  return views;
}

describe('ranking on MemoryBackend (send → top → own rank)', () => {
  it('a new record: sending → #rank / self best', async () => {
    const db = seededDb(10, (i) => 50_000 + i * 1000); // 50.0 … 59.0 s
    const { ranking, store } = client(db, 'me');
    const views = await finish(ranking, 54_500);
    expect(views[0]).toEqual({ kind: 'sending' });
    expect(views.at(-1)).toEqual({ kind: 'ranked', rank: '6', improved: true, bestMs: 54_500 });
    expect(store.get().onlineBest.bayside_v2?.survival).toBe(54_500);
    expect(store.get().pending).toEqual({});
    const top = await ranking.client.board('bayside_v2', 'survival', true);
    expect(top.ok && top.view.rows.find((r) => r.me)?.rank).toBe(6);
  });

  it('a tie shares the rank', async () => {
    const db = seededDb(10, (i) => 50_000 + i * 1000);
    const { ranking } = client(db, 'me');
    const views = await finish(ranking, 53_000);
    expect(views.at(-1)).toMatchObject({ kind: 'ranked', rank: '4', improved: true });
  });

  it('outside the top 50: count of faster entries + 1', async () => {
    const db = seededDb(70, (i) => 45_000 + i * 100); // 45.0 … 51.9 s
    const { ranking } = client(db, 'me');
    const views = await finish(ranking, 52_000);
    expect(views.at(-1)).toEqual({ kind: 'ranked', rank: '71', improved: true, bestMs: 52_000 });
    const top = await ranking.client.board('bayside_v2', 'survival');
    expect(top.ok && top.view.rows).toHaveLength(RANK.RANK_TOP_N);
    expect(top.ok && top.view.myRank).toBe('71');
  });

  it('a slower run is not sent: shows the rank of the own best', async () => {
    const db = seededDb(5, (i) => 50_000 + i * 1000);
    const { ranking, b } = client(db, 'me');
    await finish(ranking, 52_500);
    const sets = b.calls.set ?? 0;
    const views = await finish(ranking, 58_000);
    expect(b.calls.set ?? 0).toBe(sets);
    expect(views.at(-1)).toEqual({ kind: 'ranked', rank: '4', improved: false, bestMs: 52_500 });
  });

  it('unranked runs show the reason; no name → noName (queued)', async () => {
    const db = seededDb(3, (i) => 50_000 + i * 1000);
    const { ranking, store } = client(db, 'me');
    expect(await finish(ranking, 52_000, { ...NO_FLAGS, seed: true })).toEqual([{ kind: 'ineligible', reason: '?seed 指定' }]);
    expect(store.get().pending).toEqual({});
    store.mutate((d) => (d.name = null));
    expect(await finish(ranking, 52_000)).toEqual([{ kind: 'noName' }]);
    expect(store.get().pending.bayside_v2?.survival?.timeMs).toBe(52_000);
  });

  it('a run failing validateRun is not sent', async () => {
    const db = seededDb(1, () => 60_000);
    const { ranking, b } = client(db, 'me');
    const views: ResultOnlineView[] = [];
    await ranking.onRunFinished({ ...run(50_000), splitsMs: [1, 2, 3, 50_000] }, NO_FLAGS, (v) => views.push(v));
    expect(views).toEqual([{ kind: 'ineligible', reason: '記録の検証エラー' }]);
    expect(b.calls.set ?? 0).toBe(0);
  });

  it('DNF shows nothing', async () => {
    const { ranking } = client(seededDb(1, () => 60_000), 'me');
    const views: ResultOnlineView[] = [];
    await ranking.onRunFinished({ ...run(120_000), outcome: 'dnf' }, NO_FLAGS, (v) => views.push(v));
    expect(views).toEqual([]);
  });

  it('two players see each other', async () => {
    const db = seededDb(0, () => 0);
    const a = client(db, 'alice');
    const b = client(db, 'bob');
    await finish(a.ranking, 55_000);
    await finish(b.ranking, 54_000);
    const top = await a.ranking.client.board('bayside_v2', 'survival', true);
    expect(top.ok && top.view.rows.map((r) => [r.name, r.rank, r.me])).toEqual([
      ['BOB', 1, false],
      ['ALICE', 2, true],
    ]);
  });

  for (const mode of ['timeattack', 'survival'] as const) {
    it(`${mode}: same name on two devices shows one row (the best), ranks without gaps, own rank consistent`, async () => {
      const db = new MemoryDb();
      const e = (name: string, timeMs: number, at = 1) => ({ name, timeMs, at, appVersion: 'dev' });
      db.root = {
        v1: {
          config: { boards: boardConfigs(COURSES) },
          lb: { bayside_v2: { [mode]: { a: e('A', 50_000), phone: e('ME', 51_000), me: e(' me ', 53_000), b: e('B', 52_000), c: e('c', 54_000), c2: e('C', 55_000) } } },
        },
      };
      const { ranking } = client(db, 'me');
      const top = await ranking.client.board('bayside_v2', mode, true);
      expect(top.ok && top.view.rows.map((r) => [r.uid, r.rank, r.me])).toEqual([
        ['a', 1, false],
        ['phone', 2, true],
        ['b', 3, false],
        ['c', 4, false],
      ]);
      expect(top.ok && [top.view.myRank, top.view.myBestMs]).toEqual(['2', 51_000]);
    });
  }

  it('outside the top: faster same-name duplicates count once', async () => {
    const db = seededDb(RANK.RANK_TOP_N + 10, (i) => 45_000 + i * 100);
    // a second device of P0 (slower than its best) inside the faster range
    (db.root as any).v1.lb.bayside_v2.survival.dup = { name: 'p0', timeMs: 45_050, at: 1, appVersion: 'dev' };
    const { ranking } = client(db, 'me');
    const views = await finish(ranking, 52_000);
    expect(views.at(-1)).toMatchObject({ kind: 'ranked', rank: String(RANK.RANK_TOP_N + 10 + 1) });
  });

  it('the cache serves the list for RANK_CACHE_TTL and the offline view', async () => {
    const db = seededDb(3, (i) => 50_000 + i * 1000);
    let t = 0;
    const b = new MemoryBackend({ uid: 'me', db, rules: LB_RULES });
    const online = new OnlineService({ load: async () => b });
    const c = new RankingClient(online, new OnlineStore(null), () => t);
    await c.board('bayside_v2', 'survival');
    const n = b.calls.queryOrdered;
    t = RANK.RANK_CACHE_TTL - 1;
    await c.board('bayside_v2', 'survival');
    expect(b.calls.queryOrdered).toBe(n);
    t = RANK.RANK_CACHE_TTL;
    b.setConnected(false);
    const r = await c.board('bayside_v2', 'survival');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.cached?.rows).toHaveLength(3);
    expect(!r.ok && r.cached?.fetchedAt).toBe(0);
  });
});

describe('LB_RULES (database.rules.json, SPEC 15.8)', () => {
  const entry = (timeMs: number, extra: Record<string, unknown> = {}) => ({
    name: 'X',
    timeMs,
    at: { '.sv': 'timestamp' },
    appVersion: 'dev',
    ...extra,
  });

  it('self best only, 15 s apart, inside the board range, own uid, known board', async () => {
    let now = 1_000_000;
    const db = seededDb(0, () => 0);
    const b = new MemoryBackend({ uid: 'me', db, rules: LB_RULES, now: () => now });
    await b.init();
    const p = '/v1/lb/bayside_v2/survival/me';
    expect((await b.set(p, entry(50_000))).ok).toBe(true);
    now += 20_000;
    expect(await b.set(p, entry(51_000))).toEqual({ ok: false, reason: 'denied' }); // slower
    expect((await b.set(p, entry(49_000))).ok).toBe(true);
    now += 5_000;
    expect(await b.set(p, entry(48_000))).toEqual({ ok: false, reason: 'denied' }); // < 15 s
    expect((await b.update(p, { name: 'NEW' })).ok).toBe(true); // name only
    expect(await b.set(p, entry(30_000))).toEqual({ ok: false, reason: 'denied' }); // < minMs
    expect(await b.set('/v1/lb/bayside_v2/survival/other', entry(50_000))).toEqual({ ok: false, reason: 'denied' });
    expect(await b.set('/v1/lb/unknown_v1/survival/me', entry(50_000))).toEqual({ ok: false, reason: 'denied' });
    expect(await b.set('/v1/lb/bayside_v2/race/me', entry(50_000))).toEqual({ ok: false, reason: 'denied' });
    expect(await b.remove(p)).toEqual({ ok: false, reason: 'denied' });
    expect(await b.set('/v1/config/boards/x', { minMs: 0 })).toEqual({ ok: false, reason: 'denied' });
  });
});
