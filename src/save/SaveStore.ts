// Save data (SPEC 5.6), Phase 2 minimum: per-course bestMs and bestSplitsMs, plus settings.autoAccel
// (touch UI, SPEC 3.8). Pure TS (storage is
// injected). Key `hda.v1.save`. Storage exceptions (quota, private mode) and broken JSON are
// swallowed: the store keeps working from memory. Unknown fields (Phase 4: settings, medals, plays…)
// are preserved when writing back.

export const SAVE_KEY = 'hda.v1.save';
export const SAVE_VERSION = 1;

/** The part of Web Storage the store needs (stubbed in tests). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface CourseBest {
  bestMs: number | null;
  /** Checkpoint splits and the goal (ms), same length as checkpoints + 1. */
  bestSplitsMs: number[] | null;
}

interface CourseSave extends CourseBest {
  courseVersion: number;
  [extra: string]: unknown;
}

interface SaveData {
  version: number;
  courses: Record<string, CourseSave>;
  [extra: string]: unknown;
}

/** localStorage if reachable (accessing it can throw in sandboxed / private contexts). */
export function browserStorage(): StorageLike | null {
  try {
    const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
    return ls ?? null;
  } catch {
    return null;
  }
}

const isMs = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

function fresh(): SaveData {
  return { version: SAVE_VERSION, courses: {} };
}

/** Parse and sanitise stored JSON; anything unusable becomes a fresh save. */
function parse(raw: string | null): SaveData {
  if (raw === null) return fresh();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return fresh();
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return fresh();
  const d = data as Record<string, unknown>;
  if (d.version !== SAVE_VERSION) return fresh();
  const out: SaveData = { ...d, version: SAVE_VERSION, courses: {} };
  const courses = d.courses;
  if (courses && typeof courses === 'object' && !Array.isArray(courses)) {
    for (const [id, c] of Object.entries(courses as Record<string, unknown>)) {
      if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
      const r = c as Record<string, unknown>;
      if (typeof r.courseVersion !== 'number') continue;
      const splits = Array.isArray(r.bestSplitsMs) && r.bestSplitsMs.every(isMs) ? (r.bestSplitsMs as number[]) : null;
      out.courses[id] = {
        ...r,
        courseVersion: r.courseVersion,
        bestMs: isMs(r.bestMs) ? r.bestMs : null,
        bestSplitsMs: splits,
      };
    }
  }
  return out;
}

export class SaveStore {
  private data: SaveData;

  constructor(private storage: StorageLike | null = browserStorage()) {
    let raw: string | null = null;
    try {
      raw = storage ? storage.getItem(SAVE_KEY) : null;
    } catch {
      raw = null;
    }
    this.data = parse(raw);
  }

  /**
   * Best of a course for its current data version. A record of another courseVersion is discarded
   * (SPEC 5.6: PB and splits go, other fields stay).
   */
  getBest(courseId: string, courseVersion: number): CourseBest {
    const c = this.data.courses[courseId];
    if (!c) return { bestMs: null, bestSplitsMs: null };
    if (c.courseVersion !== courseVersion) {
      c.courseVersion = courseVersion;
      c.bestMs = null;
      c.bestSplitsMs = null;
      this.write();
    }
    return { bestMs: c.bestMs, bestSplitsMs: c.bestSplitsMs ? [...c.bestSplitsMs] : null };
  }

  /**
   * A finished (non-DNF) run. Saves only a new record (time_ms < best_ms, SPEC 5.2).
   * @returns true when it was a new record.
   */
  submitRun(courseId: string, courseVersion: number, timeMs: number, splitsMs: readonly number[]): boolean {
    const prev = this.getBest(courseId, courseVersion);
    if (prev.bestMs !== null && timeMs >= prev.bestMs) return false;
    const c = this.data.courses[courseId] ?? { courseVersion, bestMs: null, bestSplitsMs: null };
    c.courseVersion = courseVersion;
    c.bestMs = timeMs;
    c.bestSplitsMs = [...splitsMs];
    this.data.courses[courseId] = c;
    this.write();
    return true;
  }

  /** settings.autoAccel (touch UI, SPEC 3.8); `fallback` when unset or not a boolean. */
  getAutoAccel(fallback: boolean): boolean {
    const s = this.data.settings;
    const v = s && typeof s === 'object' ? (s as Record<string, unknown>).autoAccel : undefined;
    return typeof v === 'boolean' ? v : fallback;
  }

  /** Save settings.autoAccel, keeping the other settings fields. */
  setAutoAccel(on: boolean): void {
    const s = this.data.settings;
    const base = s && typeof s === 'object' && !Array.isArray(s) ? (s as Record<string, unknown>) : {};
    this.data.settings = { ...base, autoAccel: on };
    this.write();
  }

  private write(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(SAVE_KEY, JSON.stringify(this.data));
    } catch {
      // quota / private mode: keep the data in memory only
    }
  }
}
