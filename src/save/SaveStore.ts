// Save data (SPEC 5.6). Pure TS (storage is injected). Key `hda.v1.save`:
//   per course: courseVersion, bestMs, bestSplitsMs, bestSectorsMs (theoretical best), medal, plays
//   settings: volume, showGhost, shake, fovFx, speedLines, autoAccel
// Ghosts live under their own key `hda.v1.ghost.<courseId>` (SPEC 5.5). A courseVersion that differs
// from the course data discards that course's PB, splits, sectors, medal and ghost (plays stay).
// Storage exceptions (quota, private mode) and broken JSON are swallowed: the store keeps working
// from memory. Unknown fields are preserved when writing back.
import { GHOST } from '../config/ghost';

export const SAVE_KEY = 'hda.v1.save';
export const SAVE_VERSION = 1;

/** The part of Web Storage the store needs (stubbed in tests). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export type Medal = 'gold' | 'silver' | 'bronze';
const MEDAL_RANK: Record<Medal, number> = { gold: 3, silver: 2, bronze: 1 };

export interface CourseBest {
  bestMs: number | null;
  /** Checkpoint splits and the goal (ms), same length as checkpoints + 1. */
  bestSplitsMs: number[] | null;
}

/** Everything saved for one course (current data version). */
export interface CourseRecord extends CourseBest {
  /** Fastest time ever per sector (start → CP1, …, last CP → goal), ms. */
  bestSectorsMs: number[] | null;
  medal: Medal | null;
  plays: number;
}

export interface Settings {
  volume: number; // 0..1
  showGhost: boolean;
  shake: number; // 0..1 camera shake scale
  fovFx: boolean;
  speedLines: boolean;
  autoAccel: boolean; // touch UI (SPEC 3.8)
}

export const DEFAULT_SETTINGS: Settings = {
  volume: 0.8,
  showGhost: true,
  shake: 1.0,
  fovFx: true,
  speedLines: true,
  autoAccel: true,
};

/** How a run ended (SPEC 5.2 v1.1). Only 'goal' can set records; every run counts as a play. */
export type RunOutcome = 'goal' | 'dnf' | 'crash' | 'courseOut';

export interface RunRecord {
  outcome: RunOutcome;
  timeMs?: number;
  splitsMs?: readonly number[];
  medal?: Medal | null;
}

export interface RunSaveResult {
  newRecord: boolean;
  /** Medal of this run that beats the saved one. */
  newMedal: boolean;
  /** Sum of the best sectors after this run (null until every sector has a time). */
  theoreticalBestMs: number | null;
}

interface CourseSave extends CourseRecord {
  courseVersion: number;
  [extra: string]: unknown;
}

interface SaveData {
  version: number;
  courses: Record<string, CourseSave>;
  settings: Record<string, unknown>;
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
const msList = (v: unknown): number[] | null => (Array.isArray(v) && v.length > 0 && v.every(isMs) ? (v as number[]) : null);
const isMedal = (v: unknown): v is Medal => v === 'gold' || v === 'silver' || v === 'bronze';

function fresh(): SaveData {
  return { version: SAVE_VERSION, courses: {}, settings: {} };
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
  const settings = d.settings && typeof d.settings === 'object' && !Array.isArray(d.settings) ? (d.settings as Record<string, unknown>) : {};
  const out: SaveData = { ...d, version: SAVE_VERSION, courses: {}, settings: { ...settings } };
  const courses = d.courses;
  if (courses && typeof courses === 'object' && !Array.isArray(courses)) {
    for (const [id, c] of Object.entries(courses as Record<string, unknown>)) {
      if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
      const r = c as Record<string, unknown>;
      if (typeof r.courseVersion !== 'number') continue;
      out.courses[id] = {
        ...r,
        courseVersion: r.courseVersion,
        bestMs: isMs(r.bestMs) ? r.bestMs : null,
        bestSplitsMs: msList(r.bestSplitsMs),
        bestSectorsMs: msList(r.bestSectorsMs),
        medal: isMedal(r.medal) ? r.medal : null,
        plays: typeof r.plays === 'number' && Number.isInteger(r.plays) && r.plays >= 0 ? r.plays : 0,
      };
    }
  }
  return out;
}

function emptyCourse(courseVersion: number): CourseSave {
  return { courseVersion, bestMs: null, bestSplitsMs: null, bestSectorsMs: null, medal: null, plays: 0 };
}

export function ghostKey(courseId: string): string {
  return GHOST.STORAGE_PREFIX + courseId;
}

export class SaveStore {
  private data: SaveData;
  /** In-memory ghosts (also the fallback when storage fails). */
  private ghosts = new Map<string, string | null>();

  constructor(private storage: StorageLike | null = browserStorage()) {
    this.data = parse(this.read(SAVE_KEY));
  }

  private read(key: string): string | null {
    try {
      return this.storage ? this.storage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  /** The course entry for this data version (a stale version is reset first, SPEC 5.6). */
  private course(courseId: string, courseVersion: number, create: boolean): CourseSave | null {
    let c = this.data.courses[courseId];
    if (c && c.courseVersion !== courseVersion) {
      c.courseVersion = courseVersion;
      c.bestMs = null;
      c.bestSplitsMs = null;
      c.bestSectorsMs = null;
      c.medal = null;
      this.dropGhost(courseId);
      this.write();
    }
    if (!c && create) {
      c = emptyCourse(courseVersion);
      this.data.courses[courseId] = c;
    }
    return c ?? null;
  }

  /**
   * Best of a course for its current data version. A record of another courseVersion is discarded
   * (SPEC 5.6: PB, splits and ghost go, other fields stay).
   */
  getBest(courseId: string, courseVersion: number): CourseBest {
    const c = this.course(courseId, courseVersion, false);
    if (!c) return { bestMs: null, bestSplitsMs: null };
    return { bestMs: c.bestMs, bestSplitsMs: c.bestSplitsMs ? [...c.bestSplitsMs] : null };
  }

  /** Full record of a course (course select / result screen). */
  getCourseRecord(courseId: string, courseVersion: number): CourseRecord {
    const c = this.course(courseId, courseVersion, false) ?? emptyCourse(courseVersion);
    return {
      bestMs: c.bestMs,
      bestSplitsMs: c.bestSplitsMs ? [...c.bestSplitsMs] : null,
      bestSectorsMs: c.bestSectorsMs ? [...c.bestSectorsMs] : null,
      medal: c.medal,
      plays: c.plays,
    };
  }

  /**
   * A finished (non-DNF) run. Saves only a new record (time_ms < best_ms, SPEC 5.2).
   * @returns true when it was a new record.
   */
  submitRun(courseId: string, courseVersion: number, timeMs: number, splitsMs: readonly number[]): boolean {
    const c = this.course(courseId, courseVersion, true)!;
    if (c.bestMs !== null && timeMs >= c.bestMs) return false;
    c.bestMs = timeMs;
    c.bestSplitsMs = [...splitsMs];
    this.write();
    return true;
  }

  /**
   * Any finished run (SPEC 5.2 / 5.6): counts a play; a goal also updates the sector bests
   * (theoretical best), the medal and the PB. DNF / crash / course-out save nothing else.
   */
  recordRun(courseId: string, courseVersion: number, run: RunRecord): RunSaveResult {
    const c = this.course(courseId, courseVersion, true)!;
    c.plays++;
    let newRecord = false;
    let newMedal = false;
    if (run.outcome === 'goal' && run.timeMs !== undefined && run.splitsMs) {
      const splits = run.splitsMs;
      // sector bests (each sector = split[i] − split[i−1], split[−1] = 0)
      const best = c.bestSectorsMs && c.bestSectorsMs.length === splits.length ? c.bestSectorsMs : null;
      c.bestSectorsMs = splits.map((t, i) => {
        const sec = t - (i > 0 ? splits[i - 1] : 0);
        return best ? Math.min(best[i], sec) : sec;
      });
      if (run.medal && (!c.medal || MEDAL_RANK[run.medal] > MEDAL_RANK[c.medal])) {
        c.medal = run.medal;
        newMedal = true;
      }
      if (c.bestMs === null || run.timeMs < c.bestMs) {
        c.bestMs = run.timeMs;
        c.bestSplitsMs = [...splits];
        newRecord = true;
      }
    }
    this.write();
    const sectors = c.bestSectorsMs;
    return { newRecord, newMedal, theoreticalBestMs: sectors ? sectors.reduce((a, b) => a + b, 0) : null };
  }

  /** Ghost data (base64, SPEC 5.5) of the course's PB run; null if none or of another version. */
  getGhost(courseId: string, courseVersion: number): string | null {
    const c = this.course(courseId, courseVersion, false);
    if (!c || c.bestMs === null) return null;
    if (this.ghosts.has(courseId)) return this.ghosts.get(courseId) ?? null;
    const g = this.read(ghostKey(courseId));
    this.ghosts.set(courseId, g);
    return g;
  }

  /** Save the PB run's ghost (call after recordRun reported a new record). */
  setGhost(courseId: string, data: string): void {
    this.ghosts.set(courseId, data);
    if (!this.storage) return;
    try {
      this.storage.setItem(ghostKey(courseId), data);
    } catch {
      // quota: the ghost stays in memory for this session
    }
  }

  private dropGhost(courseId: string): void {
    this.ghosts.set(courseId, null);
    try {
      this.storage?.removeItem?.(ghostKey(courseId));
    } catch {
      // ignore
    }
  }

  /** Current settings (defaults for missing / malformed fields). */
  getSettings(): Settings {
    const s = this.data.settings;
    const num = (k: keyof Settings, lo: number, hi: number) => {
      const v = s[k];
      return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : (DEFAULT_SETTINGS[k] as number);
    };
    const bool = (k: keyof Settings) => (typeof s[k] === 'boolean' ? (s[k] as boolean) : (DEFAULT_SETTINGS[k] as boolean));
    return {
      volume: num('volume', 0, 1),
      showGhost: bool('showGhost'),
      shake: num('shake', 0, 1),
      fovFx: bool('fovFx'),
      speedLines: bool('speedLines'),
      autoAccel: bool('autoAccel'),
    };
  }

  /** Change some settings (others, and unknown fields, are kept). */
  setSettings(patch: Partial<Settings>): void {
    this.data.settings = { ...this.data.settings, ...patch };
    this.write();
  }

  /** settings.autoAccel (touch UI, SPEC 3.8); `fallback` when unset or not a boolean. */
  getAutoAccel(fallback: boolean): boolean {
    const v = this.data.settings.autoAccel;
    return typeof v === 'boolean' ? v : fallback;
  }

  /** Save settings.autoAccel, keeping the other settings fields. */
  setAutoAccel(on: boolean): void {
    this.setSettings({ autoAccel: on });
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
