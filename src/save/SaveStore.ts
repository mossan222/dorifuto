// Save data (SPEC 5.6 / 12). Pure TS (storage is injected). Key `hda.v1.save`, data version 2:
//   records[mode][courseId]: courseVersion, bestMs, bestSplitsMs, bestSectorsMs (theoretical best), medal, plays
//   mode: the last selected game mode (SPEC 12)
//   settings: volume, showGhost, topGhost, shake, fovFx, speedLines, autoAccel, cameraView, introCam (v1.6),
//     weather, rearView (v1.7, docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.7: same data version)
//   skins (v1.5, SPEC_DRIFT_AND_SKINS 3.6): { selected, unlocked } — unknown ids dropped, 'default' always
//   unlocked, a selected skin that is not unlocked falls back to 'default'
// Ghosts live under their own key `hda.v1.ghost.<mode>.<courseId>` (SPEC 5.5). A courseVersion that
// differs from the course data discards that course × mode's PB, splits, sectors, medal and ghost (plays stay).
// Data version 1 (one record per course, played with HP) is migrated to records.survival, and its ghosts
// (`hda.v1.ghost.<courseId>`) to the survival ghost keys.
// Storage exceptions (quota, private mode) and broken JSON are swallowed: the store keeps working
// from memory. Unknown fields are preserved when writing back.
import { GHOST } from '../config/ghost';
import { REPLAY } from '../config/replay';
import { REAR_VIEWS, type RearViewSetting } from '../config/rearView';
import { WEATHERS, type Weather } from '../config/weather';
import { DEFAULT_SKIN, isSkinId, SKIN_IDS, type SkinId } from '../config/skins';
import { DEFAULT_MODE, GAME_MODES, isGameMode, type GameMode } from '../gameplay/GameMode';

export const SAVE_KEY = 'hda.v1.save';
export const SAVE_VERSION = 2;
/** Data version migrated on load (SPEC 5.6). */
const LEGACY_VERSION = 1;
/** v1 records were played with the HP rules. */
const LEGACY_MODE: GameMode = 'survival';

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

/** Everything saved for one course × mode (current data version). */
export interface CourseRecord extends CourseBest {
  /** Fastest time ever per sector (start → CP1, …, last CP → goal), ms. */
  bestSectorsMs: number[] | null;
  medal: Medal | null;
  plays: number;
}

export interface Settings {
  volume: number; // 0..1
  showGhost: boolean;
  /** v1.4 (SPEC 15.11): race the online #1's ghost too (online on only). */
  topGhost: boolean;
  shake: number; // 0..1 camera shake scale
  fovFx: boolean;
  speedLines: boolean;
  autoAccel: boolean; // touch UI (SPEC 3.8)
  /** v1.6 driving view (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.10): third person / first person. */
  cameraView: CameraViewSetting;
  /** v1.6 start intro camera on / off. */
  introCam: boolean;
  /** v1.7 weather (all courses; visual / sound only — records are shared). */
  weather: Weather;
  /** v1.7 rear view in the cockpit view: off / approach radar / small mirror. */
  rearView: RearViewSetting;
  /** v1.8 photo mode watermark (logo + course + time) on the saved PNG (docs/SPEC_REPLAY_AND_PHOTO.md 3.5). */
  photoWatermark: boolean;
}

export const CAMERA_VIEWS = ['chase', 'cockpit'] as const;
export type CameraViewSetting = (typeof CAMERA_VIEWS)[number];

export const DEFAULT_SETTINGS: Settings = {
  volume: 0.8,
  showGhost: true,
  topGhost: true,
  shake: 1.0,
  fovFx: true,
  speedLines: true,
  autoAccel: true,
  cameraView: 'chase',
  introCam: true,
  weather: 'clear',
  rearView: 'radar',
  photoWatermark: true,
};

/** Skin choice and unlocks (v1.5). */
export interface SkinSave {
  selected: SkinId;
  /** Always contains 'default', in SKIN_IDS order. */
  unlocked: SkinId[];
}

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

type CourseMap = Record<string, CourseSave>;

interface SaveData {
  version: number;
  records: Record<GameMode, CourseMap>;
  settings: Record<string, unknown>;
  mode?: unknown;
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
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function emptyRecords(): Record<GameMode, CourseMap> {
  return { timeattack: {}, survival: {} };
}

function fresh(): SaveData {
  return { version: SAVE_VERSION, records: emptyRecords(), settings: {} };
}

/** Sanitise one course map (`{ courseId: record }`); malformed entries are dropped. */
function parseCourses(courses: unknown): CourseMap {
  const out: CourseMap = {};
  if (!isObj(courses)) return out;
  for (const [id, c] of Object.entries(courses)) {
    if (!isObj(c)) continue;
    if (typeof c.courseVersion !== 'number') continue;
    out[id] = {
      ...c,
      courseVersion: c.courseVersion,
      bestMs: isMs(c.bestMs) ? c.bestMs : null,
      bestSplitsMs: msList(c.bestSplitsMs),
      bestSectorsMs: msList(c.bestSectorsMs),
      medal: isMedal(c.medal) ? c.medal : null,
      plays: typeof c.plays === 'number' && Number.isInteger(c.plays) && c.plays >= 0 ? c.plays : 0,
    };
  }
  return out;
}

/**
 * Parse and sanitise stored JSON; anything unusable becomes a fresh save. `migrated` is true when a
 * data version 1 save was converted (its records become survival records).
 */
function parse(raw: string | null): { data: SaveData; migrated: boolean } {
  if (raw === null) return { data: fresh(), migrated: false };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { data: fresh(), migrated: false };
  }
  if (!isObj(data)) return { data: fresh(), migrated: false };
  const settings = isObj(data.settings) ? data.settings : {};
  if (data.version === LEGACY_VERSION) {
    const { courses, ...rest } = data;
    const records = emptyRecords();
    records[LEGACY_MODE] = parseCourses(courses);
    return { data: { ...rest, version: SAVE_VERSION, records, settings: { ...settings } }, migrated: true };
  }
  if (data.version !== SAVE_VERSION) return { data: fresh(), migrated: false };
  const src = isObj(data.records) ? data.records : {};
  const records = emptyRecords();
  for (const m of GAME_MODES) records[m] = parseCourses(src[m]);
  return { data: { ...data, version: SAVE_VERSION, records, settings: { ...settings } }, migrated: false };
}

function emptyCourse(courseVersion: number): CourseSave {
  return { courseVersion, bestMs: null, bestSplitsMs: null, bestSectorsMs: null, medal: null, plays: 0 };
}

/** Storage key of a course × mode ghost (SPEC 5.5 / 5.6). */
export function ghostKey(courseId: string, mode: GameMode): string {
  return `${GHOST.STORAGE_PREFIX}${mode}.${courseId}`;
}

/** Storage key of a course × mode PB input tape (v1.8, docs/SPEC_REPLAY_AND_PHOTO.md 2.2). */
export function replayKey(courseId: string, mode: GameMode): string {
  return `${REPLAY.STORAGE_PREFIX}${mode}.${courseId}`;
}

/** Data version 1 ghost key (migrated to the survival key on load). */
export function legacyGhostKey(courseId: string): string {
  return GHOST.STORAGE_PREFIX + courseId;
}

export class SaveStore {
  private data: SaveData;
  /** In-memory ghosts by `mode.courseId` (also the fallback when storage fails). */
  private ghosts = new Map<string, string | null>();
  /** v1.8 PB input tapes, the same way. */
  private replays = new Map<string, string | null>();

  constructor(private storage: StorageLike | null = browserStorage()) {
    const { data, migrated } = parse(this.read(SAVE_KEY));
    this.data = data;
    if (migrated) this.migrateGhosts();
  }

  private read(key: string): string | null {
    try {
      return this.storage ? this.storage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  /** v1 → v2: move each course's ghost to its survival key, then save the converted data once. */
  private migrateGhosts(): void {
    for (const id of Object.keys(this.data.records[LEGACY_MODE])) {
      const old = this.read(legacyGhostKey(id));
      if (old === null) continue;
      this.ghosts.set(`${LEGACY_MODE}.${id}`, old);
      try {
        if (this.storage && this.read(ghostKey(id, LEGACY_MODE)) === null) this.storage.setItem(ghostKey(id, LEGACY_MODE), old);
        this.storage?.removeItem?.(legacyGhostKey(id));
      } catch {
        // quota: the ghost stays in memory (and under the old key) for this session
      }
    }
    this.write();
  }

  /** The course × mode entry for this data version (a stale version is reset first, SPEC 5.6). */
  private course(courseId: string, courseVersion: number, mode: GameMode, create: boolean): CourseSave | null {
    const map = this.data.records[mode];
    let c = map[courseId];
    if (c && c.courseVersion !== courseVersion) {
      c.courseVersion = courseVersion;
      c.bestMs = null;
      c.bestSplitsMs = null;
      c.bestSectorsMs = null;
      c.medal = null;
      this.dropGhost(courseId, mode);
      this.write();
    }
    if (!c && create) {
      c = emptyCourse(courseVersion);
      map[courseId] = c;
    }
    return c ?? null;
  }

  /** Last selected game mode (SPEC 12); DEFAULT_MODE when unset or invalid. */
  getMode(): GameMode {
    return isGameMode(this.data.mode) ? this.data.mode : DEFAULT_MODE;
  }

  setMode(mode: GameMode): void {
    if (this.data.mode === mode) return;
    this.data.mode = mode;
    this.write();
  }

  /**
   * Best of a course × mode for its current data version. A record of another courseVersion is
   * discarded (SPEC 5.6: PB, splits and ghost go, other fields stay).
   */
  getBest(courseId: string, courseVersion: number, mode: GameMode): CourseBest {
    const c = this.course(courseId, courseVersion, mode, false);
    if (!c) return { bestMs: null, bestSplitsMs: null };
    return { bestMs: c.bestMs, bestSplitsMs: c.bestSplitsMs ? [...c.bestSplitsMs] : null };
  }

  /** Full record of a course × mode (course select / result screen). */
  getCourseRecord(courseId: string, courseVersion: number, mode: GameMode): CourseRecord {
    const c = this.course(courseId, courseVersion, mode, false) ?? emptyCourse(courseVersion);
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
  submitRun(courseId: string, courseVersion: number, mode: GameMode, timeMs: number, splitsMs: readonly number[]): boolean {
    const c = this.course(courseId, courseVersion, mode, true)!;
    if (c.bestMs !== null && timeMs >= c.bestMs) return false;
    c.bestMs = timeMs;
    c.bestSplitsMs = [...splitsMs];
    this.write();
    return true;
  }

  /**
   * Any finished run (SPEC 5.2 / 5.6): counts a play; a goal also updates the sector bests
   * (theoretical best), the medal and the PB of that mode. DNF / crash / course-out save nothing else.
   */
  recordRun(courseId: string, courseVersion: number, mode: GameMode, run: RunRecord): RunSaveResult {
    const c = this.course(courseId, courseVersion, mode, true)!;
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

  /** Ghost data (base64, SPEC 5.5) of the course × mode PB run; null if none or of another version. */
  getGhost(courseId: string, courseVersion: number, mode: GameMode): string | null {
    const c = this.course(courseId, courseVersion, mode, false);
    if (!c || c.bestMs === null) return null;
    const k = `${mode}.${courseId}`;
    if (this.ghosts.has(k)) return this.ghosts.get(k) ?? null;
    const g = this.read(ghostKey(courseId, mode));
    this.ghosts.set(k, g);
    return g;
  }

  /** Save the PB run's ghost (call after recordRun reported a new record). */
  setGhost(courseId: string, mode: GameMode, data: string): void {
    this.ghosts.set(`${mode}.${courseId}`, data);
    if (!this.storage) return;
    try {
      this.storage.setItem(ghostKey(courseId, mode), data);
    } catch {
      // quota: the ghost stays in memory for this session
    }
  }

  private dropGhost(courseId: string, mode: GameMode): void {
    this.ghosts.set(`${mode}.${courseId}`, null);
    this.replays.set(`${mode}.${courseId}`, null);
    try {
      this.storage?.removeItem?.(ghostKey(courseId, mode));
      this.storage?.removeItem?.(replayKey(courseId, mode));
    } catch {
      // ignore
    }
  }

  /**
   * v1.8: the PB run's input tape (HDAR base64) of course × mode; null if none or of another version (the
   * same discard rule as the ghost).
   */
  getReplay(courseId: string, courseVersion: number, mode: GameMode): string | null {
    const c = this.course(courseId, courseVersion, mode, false);
    if (!c || c.bestMs === null) return null;
    const k = `${mode}.${courseId}`;
    if (this.replays.has(k)) return this.replays.get(k) ?? null;
    const g = this.read(replayKey(courseId, mode));
    this.replays.set(k, g);
    return g;
  }

  /** Save the PB run's input tape (with setGhost, after a new record). Quota: kept in memory. */
  setReplay(courseId: string, mode: GameMode, data: string | null): void {
    const k = `${mode}.${courseId}`;
    this.replays.set(k, data);
    if (!this.storage) return;
    try {
      if (data === null) this.storage.removeItem?.(replayKey(courseId, mode));
      else this.storage.setItem(replayKey(courseId, mode), data);
    } catch {
      // quota: the tape stays in memory for this session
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
      topGhost: bool('topGhost'),
      shake: num('shake', 0, 1),
      fovFx: bool('fovFx'),
      speedLines: bool('speedLines'),
      autoAccel: bool('autoAccel'),
      cameraView: (CAMERA_VIEWS as readonly unknown[]).includes(s.cameraView) ? (s.cameraView as CameraViewSetting) : DEFAULT_SETTINGS.cameraView,
      introCam: bool('introCam'),
      weather: (WEATHERS as readonly unknown[]).includes(s.weather) ? (s.weather as Weather) : DEFAULT_SETTINGS.weather,
      rearView: (REAR_VIEWS as readonly unknown[]).includes(s.rearView) ? (s.rearView as RearViewSetting) : DEFAULT_SETTINGS.rearView,
      photoWatermark: bool('photoWatermark'),
    };
  }

  /** Selected skin and unlocked skins (sanitised; v1.5). */
  getSkins(): SkinSave {
    const raw = isObj(this.data.skins) ? this.data.skins : {};
    const list = Array.isArray(raw.unlocked) ? raw.unlocked : [];
    const unlocked = SKIN_IDS.filter((id) => id === DEFAULT_SKIN || list.includes(id));
    const selected = isSkinId(raw.selected) && unlocked.includes(raw.selected) ? raw.selected : DEFAULT_SKIN;
    return { selected, unlocked };
  }

  /** Select an unlocked skin. @returns false (nothing saved) for an unknown or locked one. */
  setSelectedSkin(id: unknown): boolean {
    const s = this.getSkins();
    if (!isSkinId(id) || !s.unlocked.includes(id)) return false;
    this.putSkins({ ...s, selected: id });
    return true;
  }

  /** Add unlocked skins (unknown ids ignored). @returns the ones that were not unlocked before. */
  unlockSkins(ids: readonly unknown[]): SkinId[] {
    const s = this.getSkins();
    const added = SKIN_IDS.filter((id) => !s.unlocked.includes(id) && ids.includes(id));
    if (added.length) this.putSkins({ selected: s.selected, unlocked: SKIN_IDS.filter((id) => s.unlocked.includes(id) || added.includes(id)) });
    return added;
  }

  private putSkins(s: SkinSave): void {
    const prev = isObj(this.data.skins) ? this.data.skins : {};
    this.data.skins = { ...prev, selected: s.selected, unlocked: [...s.unlocked] };
    this.write();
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
