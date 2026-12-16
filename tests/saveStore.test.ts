// SaveStore (SPEC 5.6, TASKS 2-8 / 4-3): PB only on a new record, courseVersion mismatch discards,
// storage exceptions / broken JSON never crash (stub storage); settings, medals, plays, sector bests
// (theoretical best) and ghosts; per-mode records, the last mode and the v1 → v2 migration (SPEC 12).
import { describe, expect, it } from 'vitest';
import type { GameMode } from '../src/gameplay/GameMode';
import { DEFAULT_SETTINGS, ghostKey, legacyGhostKey, replayKey, SAVE_KEY, SaveStore, type StorageLike } from '../src/save/SaveStore';

const S: GameMode = 'survival';
const TA: GameMode = 'timeattack';

class MemStorage implements StorageLike {
  removeItem(k: string): void {
    this.map.delete(k);
  }
  map = new Map<string, string>();
  writes = 0;
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.writes++;
    this.map.set(k, v);
  }
}

const SPLITS = [12340, 26020, 34870];

describe('SaveStore (SPEC 5.6)', () => {
  it('first clear saves; slower or equal runs do not; faster ones do', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    expect(s.getBest('bayside', 2, S)).toEqual({ bestMs: null, bestSplitsMs: null });
    expect(s.submitRun('bayside', 2, S, 34870, SPLITS)).toBe(true);
    expect(st.writes).toBe(1);
    expect(s.submitRun('bayside', 2, S, 34871, [1, 2, 34871])).toBe(false);
    expect(s.submitRun('bayside', 2, S, 34870, [1, 2, 34870])).toBe(false); // equal is not a record
    expect(st.writes).toBe(1);
    expect(s.submitRun('bayside', 2, S, 34000, [12000, 25000, 34000])).toBe(true);
    expect(st.writes).toBe(2);
    // a new store reads it back
    const again = new SaveStore(st);
    expect(again.getBest('bayside', 2, S)).toEqual({ bestMs: 34000, bestSplitsMs: [12000, 25000, 34000] });
    const json = JSON.parse(st.map.get(SAVE_KEY)!);
    expect(json.version).toBe(2);
    expect(json.records.survival.bayside.courseVersion).toBe(2);
  });

  it('getBest returns a copy (callers cannot corrupt the store)', () => {
    const s = new SaveStore(new MemStorage());
    s.submitRun('bayside', 2, S, 34870, SPLITS);
    s.getBest('bayside', 2, S).bestSplitsMs![0] = 1;
    expect(s.getBest('bayside', 2, S).bestSplitsMs).toEqual(SPLITS);
  });

  it('a courseVersion mismatch discards the PB and splits but keeps other fields', () => {
    const st = new MemStorage();
    st.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 1,
        courses: { bayside: { courseVersion: 1, bestMs: 30000, bestSplitsMs: [1, 2, 30000], plays: 7 } },
        settings: { volume: 0.5 },
      }),
    );
    const s = new SaveStore(st);
    expect(s.getBest('bayside', 2, S)).toEqual({ bestMs: null, bestSplitsMs: null });
    const json = JSON.parse(st.map.get(SAVE_KEY)!);
    expect(json.records.survival.bayside).toEqual({ courseVersion: 2, bestMs: null, bestSplitsMs: null, bestSectorsMs: null, medal: null, plays: 7 });
    expect(json.settings).toEqual({ volume: 0.5 });
    expect(s.submitRun('bayside', 2, S, 40000, [1, 2, 40000])).toBe(true);
  });

  it('broken JSON / wrong shapes fall back to an empty save', () => {
    for (const raw of ['{not json', 'null', '[]', '42', '{"version":99,"courses":{}}', '{"version":1,"courses":[1]}']) {
      const st = new MemStorage();
      st.setItem(SAVE_KEY, raw);
      const s = new SaveStore(st);
      expect(s.getBest('bayside', 2, S)).toEqual({ bestMs: null, bestSplitsMs: null });
      expect(s.submitRun('bayside', 2, S, 50000, [1, 2, 50000])).toBe(true);
    }
    const st = new MemStorage();
    st.setItem(
      SAVE_KEY,
      JSON.stringify({ version: 1, courses: { bayside: { courseVersion: 2, bestMs: 'x', bestSplitsMs: [1, 'y'] } } }),
    );
    expect(new SaveStore(st).getBest('bayside', 2, S)).toEqual({ bestMs: null, bestSplitsMs: null });
  });

  it('storage exceptions never crash: the store keeps working from memory', () => {
    const throwing: StorageLike = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    const s = new SaveStore(throwing);
    expect(s.getBest('bayside', 2, S).bestMs).toBeNull();
    expect(s.submitRun('bayside', 2, S, 34870, SPLITS)).toBe(true);
    expect(s.getBest('bayside', 2, S).bestMs).toBe(34870);
    expect(s.submitRun('bayside', 2, S, 35000, SPLITS)).toBe(false);
    // no storage at all
    const none = new SaveStore(null);
    expect(none.submitRun('bayside', 2, S, 34870, SPLITS)).toBe(true);
    expect(none.getBest('bayside', 2, S).bestMs).toBe(34870);
  });
});

describe('SaveStore settings.autoAccel (SPEC 3.8)', () => {
  it('defaults to the fallback, persists, and keeps other settings / courses', () => {
    const st = new MemStorage();
    st.map.set(SAVE_KEY, JSON.stringify({ version: 1, courses: {}, settings: { volume: 0.5 } }));
    const s = new SaveStore(st);
    expect(s.getAutoAccel(true)).toBe(true);
    expect(s.getAutoAccel(false)).toBe(false);
    s.setAutoAccel(false);
    expect(s.getAutoAccel(true)).toBe(false);
    s.submitRun('bayside', 2, S, 34870, SPLITS);
    const re = new SaveStore(st);
    expect(re.getAutoAccel(true)).toBe(false);
    expect(re.getBest('bayside', 2, S).bestMs).toBe(34870);
    expect(JSON.parse(st.map.get(SAVE_KEY)!).settings.volume).toBe(0.5);
  });

  it('ignores a non-boolean stored value', () => {
    const st = new MemStorage();
    st.map.set(SAVE_KEY, JSON.stringify({ version: 1, courses: {}, settings: { autoAccel: 'yes' } }));
    expect(new SaveStore(st).getAutoAccel(true)).toBe(true);
  });
});

describe('SaveStore full version (SPEC 5.6, TASKS 4-3)', () => {
  const goal = (timeMs: number, splitsMs: number[], medal: 'gold' | 'silver' | 'bronze' | null = null) => ({
    outcome: 'goal' as const,
    timeMs,
    splitsMs,
    medal,
  });

  it('every run counts a play; only goals update PB / sectors / medal', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    expect(s.getCourseRecord('bayside', 2, S)).toEqual({ bestMs: null, bestSplitsMs: null, bestSectorsMs: null, medal: null, plays: 0 });
    for (const outcome of ['dnf', 'crash', 'courseOut'] as const) {
      const r = s.recordRun('bayside', 2, S, { outcome, timeMs: 1000, splitsMs: [400, 700, 1000] });
      expect(r).toEqual({ newRecord: false, newMedal: false, theoreticalBestMs: null });
    }
    expect(s.getCourseRecord('bayside', 2, S).plays).toBe(3);
    expect(s.getBest('bayside', 2, S).bestMs).toBeNull();
    const r = s.recordRun('bayside', 2, S, goal(60000, [20000, 40000, 60000], 'bronze'));
    expect(r).toEqual({ newRecord: true, newMedal: true, theoreticalBestMs: 60000 });
    const rec = new SaveStore(st).getCourseRecord('bayside', 2, S);
    expect(rec).toEqual({ bestMs: 60000, bestSplitsMs: [20000, 40000, 60000], bestSectorsMs: [20000, 20000, 20000], medal: 'bronze', plays: 4 });
  });

  it('theoretical best = sum of the fastest sectors over all goals, even from slower runs', () => {
    const s = new SaveStore(new MemStorage());
    s.recordRun('midtown', 1, S, goal(60000, [20000, 40000, 60000]));
    // slower overall, but a faster middle sector (15 s)
    const r = s.recordRun('midtown', 1, S, goal(61000, [23000, 38000, 61000]));
    expect(r.newRecord).toBe(false);
    expect(r.theoreticalBestMs).toBe(20000 + 15000 + 20000);
    expect(s.getCourseRecord('midtown', 1, S).bestSectorsMs).toEqual([20000, 15000, 20000]);
    expect(s.getBest('midtown', 1, S).bestMs).toBe(60000);
  });

  it('the medal only ever improves', () => {
    const s = new SaveStore(new MemStorage());
    expect(s.recordRun('bayside', 2, S, goal(50000, [1, 2, 50000], 'gold')).newMedal).toBe(true);
    expect(s.recordRun('bayside', 2, S, goal(58000, [1, 2, 58000], 'silver')).newMedal).toBe(false);
    expect(s.recordRun('bayside', 2, S, goal(70000, [1, 2, 70000], null)).newMedal).toBe(false);
    expect(s.getCourseRecord('bayside', 2, S).medal).toBe('gold');
  });

  it('ghost: saved under its own key, read back, discarded with the PB on a courseVersion change', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    expect(s.getGhost('bayside', 2, S)).toBeNull();
    s.recordRun('bayside', 2, S, goal(60000, [1, 2, 60000]));
    s.setGhost('bayside', S, 'SERBRw==');
    expect(st.map.get(ghostKey('bayside', S))).toBe('SERBRw==');
    expect(ghostKey('bayside', S)).toBe('hda.v1.ghost.survival.bayside');
    const again = new SaveStore(st);
    expect(again.getGhost('bayside', 2, S)).toBe('SERBRw==');
    // new course data version: PB, splits, sectors, medal and ghost go; plays stay
    expect(again.getGhost('bayside', 3, S)).toBeNull();
    expect(st.map.has(ghostKey('bayside', S))).toBe(false);
    expect(again.getCourseRecord('bayside', 3, S)).toEqual({ bestMs: null, bestSplitsMs: null, bestSectorsMs: null, medal: null, plays: 1 });
  });

  it('ghost storage failures keep the ghost in memory', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    s.recordRun('bayside', 2, S, goal(60000, [1, 2, 60000]));
    st.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    s.setGhost('bayside', S, 'AAAA');
    expect(s.getGhost('bayside', 2, S)).toBe('AAAA');
  });

  it('settings: defaults, clamped / typed reads, partial updates keep the rest', () => {
    const st = new MemStorage();
    st.map.set(SAVE_KEY, JSON.stringify({ version: 1, courses: {}, settings: { volume: 3, shake: 'x', fovFx: false, extra: 1 } }));
    const s = new SaveStore(st);
    expect(s.getSettings()).toEqual({ ...DEFAULT_SETTINGS, volume: 1, fovFx: false });
    s.setSettings({ showGhost: false, volume: 0.25 });
    const re = new SaveStore(st);
    expect(re.getSettings()).toEqual({ ...DEFAULT_SETTINGS, volume: 0.25, fovFx: false, showGhost: false });
    expect(JSON.parse(st.map.get(SAVE_KEY)!).settings.extra).toBe(1);
    expect(new SaveStore(new MemStorage()).getSettings()).toEqual(DEFAULT_SETTINGS);
  });
});

describe('SaveStore per game mode (SPEC 12)', () => {
  const goal = (timeMs: number, splitsMs: number[], medal: 'gold' | 'silver' | 'bronze' | null = null) => ({
    outcome: 'goal' as const,
    timeMs,
    splitsMs,
    medal,
  });

  it('PB, splits, sectors, medal and plays are independent per course × mode', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    s.recordRun('bayside', 2, TA, goal(50000, [20000, 35000, 50000], 'gold'));
    s.recordRun('bayside', 2, TA, { outcome: 'courseOut' });
    s.recordRun('bayside', 2, S, goal(60000, [22000, 40000, 60000], 'bronze'));
    const re = new SaveStore(st);
    expect(re.getCourseRecord('bayside', 2, TA)).toEqual({
      bestMs: 50000,
      bestSplitsMs: [20000, 35000, 50000],
      bestSectorsMs: [20000, 15000, 15000],
      medal: 'gold',
      plays: 2,
    });
    expect(re.getCourseRecord('bayside', 2, S)).toEqual({
      bestMs: 60000,
      bestSplitsMs: [22000, 40000, 60000],
      bestSectorsMs: [22000, 18000, 20000],
      medal: 'bronze',
      plays: 1,
    });
    // a slower survival run is still a survival record only when it beats the survival PB
    expect(re.recordRun('bayside', 2, S, goal(55000, [1, 2, 55000])).newRecord).toBe(true);
    expect(re.getBest('bayside', 2, TA).bestMs).toBe(50000);
    expect(re.getCourseRecord('midtown', 1, TA).plays).toBe(0);
  });

  it('ghosts are stored per mode; a courseVersion change only drops that mode', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    s.recordRun('bayside', 2, TA, goal(50000, [1, 2, 50000]));
    s.recordRun('bayside', 2, S, goal(60000, [1, 2, 60000]));
    s.setGhost('bayside', TA, 'VEE=');
    s.setGhost('bayside', S, 'U1Y=');
    expect(ghostKey('bayside', TA)).toBe('hda.v1.ghost.timeattack.bayside');
    const re = new SaveStore(st);
    expect(re.getGhost('bayside', 2, TA)).toBe('VEE=');
    expect(re.getGhost('bayside', 2, S)).toBe('U1Y=');
    expect(re.getGhost('bayside', 3, TA)).toBeNull();
    expect(st.map.has(ghostKey('bayside', TA))).toBe(false);
    expect(re.getGhost('bayside', 2, S)).toBe('U1Y=');
    // no PB in a mode → no ghost even if one is stored
    st.map.set(ghostKey('midtown', TA), 'AAAA');
    expect(re.getGhost('midtown', 1, TA)).toBeNull();
  });

  it('the last mode: default survival, saved, invalid values ignored', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    expect(s.getMode()).toBe('survival');
    s.setMode(TA);
    expect(new SaveStore(st).getMode()).toBe('timeattack');
    const bad = new MemStorage();
    bad.map.set(SAVE_KEY, JSON.stringify({ version: 2, records: {}, settings: {}, mode: 'drag' }));
    expect(new SaveStore(bad).getMode()).toBe('survival');
  });

  it('migrates a v1 save: records and ghosts become survival, timeattack starts empty', () => {
    const st = new MemStorage();
    st.map.set(
      SAVE_KEY,
      JSON.stringify({
        version: 1,
        courses: {
          bayside: { courseVersion: 2, bestMs: 61000, bestSplitsMs: [20000, 40000, 61000], bestSectorsMs: [20000, 20000, 21000], medal: 'silver', plays: 9 },
          midtown: { courseVersion: 1, bestMs: null, bestSplitsMs: null, plays: 3, note: 'x' },
        },
        settings: { volume: 0.4 },
        extra: true,
      }),
    );
    st.map.set(legacyGhostKey('bayside'), 'R0hP');
    expect(legacyGhostKey('bayside')).toBe('hda.v1.ghost.bayside');
    const s = new SaveStore(st);
    expect(s.getCourseRecord('bayside', 2, S)).toEqual({
      bestMs: 61000,
      bestSplitsMs: [20000, 40000, 61000],
      bestSectorsMs: [20000, 20000, 21000],
      medal: 'silver',
      plays: 9,
    });
    expect(s.getCourseRecord('bayside', 2, TA)).toEqual({ bestMs: null, bestSplitsMs: null, bestSectorsMs: null, medal: null, plays: 0 });
    expect(s.getCourseRecord('midtown', 1, S).plays).toBe(3);
    expect(s.getGhost('bayside', 2, S)).toBe('R0hP');
    expect(s.getGhost('bayside', 2, TA)).toBeNull();
    expect(s.getSettings().volume).toBe(0.4);
    expect(s.getMode()).toBe('survival');
    // written back as v2 right away; the old ghost key moved
    const json = JSON.parse(st.map.get(SAVE_KEY)!);
    expect(json.version).toBe(2);
    expect(json.courses).toBeUndefined();
    expect(json.extra).toBe(true);
    expect(json.records.survival.midtown.note).toBe('x');
    expect(json.records.timeattack).toEqual({});
    expect(st.map.get(ghostKey('bayside', S))).toBe('R0hP');
    expect(st.map.has(legacyGhostKey('bayside'))).toBe(false);
    // and it loads again as v2 without another migration
    expect(new SaveStore(st).getGhost('bayside', 2, S)).toBe('R0hP');
  });

  it('migration survives storage failures (records stay usable from memory)', () => {
    const st = new MemStorage();
    st.map.set(SAVE_KEY, JSON.stringify({ version: 1, courses: { bayside: { courseVersion: 2, bestMs: 61000, bestSplitsMs: [1, 2, 61000] } } }));
    st.map.set(legacyGhostKey('bayside'), 'R0hP');
    st.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    const s = new SaveStore(st);
    expect(s.getBest('bayside', 2, S).bestMs).toBe(61000);
    expect(s.getGhost('bayside', 2, S)).toBe('R0hP');
  });

  it('malformed v2 records fall back to empty modes', () => {
    for (const records of [null, [], { survival: [1], timeattack: 'x' }]) {
      const st = new MemStorage();
      st.map.set(SAVE_KEY, JSON.stringify({ version: 2, records, settings: {} }));
      const s = new SaveStore(st);
      expect(s.getBest('bayside', 2, S)).toEqual({ bestMs: null, bestSplitsMs: null });
      expect(s.recordRun('bayside', 2, TA, goal(50000, [1, 2, 50000])).newRecord).toBe(true);
    }
  });
});

describe('v1.8 PB input tape (docs/SPEC_REPLAY_AND_PHOTO.md 2.2)', () => {
  const goal = { outcome: 'goal' as const, timeMs: 60000, splitsMs: [20000, 40000, 60000], medal: null };

  it('saved per mode × course, read only with a PB of the same course version', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    s.setReplay('bayside', S, 'SERBUg==');
    expect(s.getReplay('bayside', 2, S)).toBeNull(); // no PB yet
    s.recordRun('bayside', 2, S, goal);
    expect(s.getReplay('bayside', 2, S)).toBe('SERBUg==');
    expect(st.map.get(replayKey('bayside', S))).toBe('SERBUg==');
    expect(s.getReplay('bayside', 2, 'timeattack')).toBeNull();
    expect(new SaveStore(st).getReplay('bayside', 2, S)).toBe('SERBUg==');
    s.setReplay('bayside', S, null); // a PB without a tape (tainted run): the old tape goes
    expect(s.getReplay('bayside', 2, S)).toBeNull();
    expect(st.map.has(replayKey('bayside', S))).toBe(false);
  });

  it('a new course version drops the tape with the ghost', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    s.recordRun('bayside', 2, S, goal);
    s.setGhost('bayside', S, 'SERBRw==');
    s.setReplay('bayside', S, 'SERBUg==');
    const again = new SaveStore(st);
    expect(again.getReplay('bayside', 3, S)).toBeNull();
    expect(st.map.has(replayKey('bayside', S))).toBe(false);
    expect(again.getGhost('bayside', 3, S)).toBeNull();
  });

  it('a storage failure (quota) keeps the tape in memory', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    s.recordRun('bayside', 2, S, goal);
    st.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    s.setReplay('bayside', S, 'AAAA');
    expect(s.getReplay('bayside', 2, S)).toBe('AAAA');
  });

  it('photo watermark setting defaults to ON', () => {
    expect(DEFAULT_SETTINGS.photoWatermark).toBe(true);
    const st = new MemStorage();
    new SaveStore(st).setSettings({ photoWatermark: false });
    expect(new SaveStore(st).getSettings().photoWatermark).toBe(false);
  });
});
