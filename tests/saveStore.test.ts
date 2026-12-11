// SaveStore, Phase 2 minimum (SPEC 5.6, TASKS 2-8): PB only on a new record, courseVersion
// mismatch discards, storage exceptions / broken JSON never crash (stub storage).
import { describe, expect, it } from 'vitest';
import { SAVE_KEY, SaveStore, type StorageLike } from '../src/save/SaveStore';

class MemStorage implements StorageLike {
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
    expect(s.getBest('bayside', 2)).toEqual({ bestMs: null, bestSplitsMs: null });
    expect(s.submitRun('bayside', 2, 34870, SPLITS)).toBe(true);
    expect(st.writes).toBe(1);
    expect(s.submitRun('bayside', 2, 34871, [1, 2, 34871])).toBe(false);
    expect(s.submitRun('bayside', 2, 34870, [1, 2, 34870])).toBe(false); // equal is not a record
    expect(st.writes).toBe(1);
    expect(s.submitRun('bayside', 2, 34000, [12000, 25000, 34000])).toBe(true);
    expect(st.writes).toBe(2);
    // a new store reads it back
    const again = new SaveStore(st);
    expect(again.getBest('bayside', 2)).toEqual({ bestMs: 34000, bestSplitsMs: [12000, 25000, 34000] });
    const json = JSON.parse(st.map.get(SAVE_KEY)!);
    expect(json.version).toBe(1);
    expect(json.courses.bayside.courseVersion).toBe(2);
  });

  it('getBest returns a copy (callers cannot corrupt the store)', () => {
    const s = new SaveStore(new MemStorage());
    s.submitRun('bayside', 2, 34870, SPLITS);
    s.getBest('bayside', 2).bestSplitsMs![0] = 1;
    expect(s.getBest('bayside', 2).bestSplitsMs).toEqual(SPLITS);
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
    expect(s.getBest('bayside', 2)).toEqual({ bestMs: null, bestSplitsMs: null });
    const json = JSON.parse(st.map.get(SAVE_KEY)!);
    expect(json.courses.bayside).toEqual({ courseVersion: 2, bestMs: null, bestSplitsMs: null, plays: 7 });
    expect(json.settings).toEqual({ volume: 0.5 });
    expect(s.submitRun('bayside', 2, 40000, [1, 2, 40000])).toBe(true);
  });

  it('broken JSON / wrong shapes fall back to an empty save', () => {
    for (const raw of ['{not json', 'null', '[]', '42', '{"version":99,"courses":{}}', '{"version":1,"courses":[1]}']) {
      const st = new MemStorage();
      st.setItem(SAVE_KEY, raw);
      const s = new SaveStore(st);
      expect(s.getBest('bayside', 2)).toEqual({ bestMs: null, bestSplitsMs: null });
      expect(s.submitRun('bayside', 2, 50000, [1, 2, 50000])).toBe(true);
    }
    const st = new MemStorage();
    st.setItem(
      SAVE_KEY,
      JSON.stringify({ version: 1, courses: { bayside: { courseVersion: 2, bestMs: 'x', bestSplitsMs: [1, 'y'] } } }),
    );
    expect(new SaveStore(st).getBest('bayside', 2)).toEqual({ bestMs: null, bestSplitsMs: null });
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
    expect(s.getBest('bayside', 2).bestMs).toBeNull();
    expect(s.submitRun('bayside', 2, 34870, SPLITS)).toBe(true);
    expect(s.getBest('bayside', 2).bestMs).toBe(34870);
    expect(s.submitRun('bayside', 2, 35000, SPLITS)).toBe(false);
    // no storage at all
    const none = new SaveStore(null);
    expect(none.submitRun('bayside', 2, 34870, SPLITS)).toBe(true);
    expect(none.getBest('bayside', 2).bestMs).toBe(34870);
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
    s.submitRun('bayside', 2, 34870, SPLITS);
    const re = new SaveStore(st);
    expect(re.getAutoAccel(true)).toBe(false);
    expect(re.getBest('bayside', 2).bestMs).toBe(34870);
    expect(JSON.parse(st.map.get(SAVE_KEY)!).settings.volume).toBe(0.5);
  });

  it('ignores a non-boolean stored value', () => {
    const st = new MemStorage();
    st.map.set(SAVE_KEY, JSON.stringify({ version: 1, courses: {}, settings: { autoAccel: 'yes' } }));
    expect(new SaveStore(st).getAutoAccel(true)).toBe(true);
  });
});
