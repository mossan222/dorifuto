// ?online=mock (SPEC 15.2 / 16.13): a MemoryBackend with the ranking rules, the board config and some
// made-up records, so the ranking UI works without Firebase; the room / index rules (ONLINE_RULES); the virtual server's latency / jitter / loss
// / clock error of SPEC 16.13 (room races, the bots share its database). Data lives in this tab only.
// v1.4 (SPEC 15.11): each board × mode also gets the #1's ghost — a synthetic run along the lane centre
// line at the constant speed that ends at the #1 time — so the 👑 1ST ghost and its name tag show.
// v1.9 (docs/SPEC_RANKING_REPLAYS.md): the top MOCK_RUNS rows get a stored run (/v1/runs, lb `rp`) and every
// row a skin `sk`, except every MOCK_OLD_EVERY-th row (an old record: grey ▶, no chip).
import { RUNS, TOP_GHOST } from '../config/online';
import { SKIN_IDS } from '../config/skins';
import type { CourseDef } from '../courses/CourseTypes';
import { GAME_MODES } from '../gameplay/GameMode';
import { GhostPlayer } from '../gameplay/Ghost';
import { createTrackPoint, Track } from '../physics/track/Track';
import { LB_READ_RULES, MemoryBackend } from './backend/MemoryBackend';
import { ONLINE_RULES } from './backend/roomRules';
import { mockNetOptions } from './mp/MockBots';
import { boardConfigs, courseBoardKey, measuredDistance } from './ranking/boardKey';
import { encodeTopGhost } from './ranking/topGhost';

const MOCK_NAMES = ['KAZE', 'drift_king', 'ハチロク', 'NightRunner', '湾岸ミッドナイト', 'R-Spec', 'yuki', 'Turbo☆', 'SLIDE', 'ghost_rider', 'AE86', '首都高'];
const MOCK_ENTRIES = 24;
/** Rows (by time) of each board × mode with a stored run; every MOCK_OLD_EVERY-th row is an old record. */
const MOCK_RUNS = 12;
const MOCK_OLD_EVERY = 4;

/** Small deterministic PRNG (the mock list is the same on every load). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A ghost that drives the course at constant speed and reaches the goal after `timeMs` (null if too big). */
export function mockTopGhostData(course: CourseDef, timeMs: number, track: Track = Track.fromSource(course)): string | null {
  const rate = TOP_GHOST.RATE;
  const dur = timeMs / 1000;
  const n = Math.ceil(dur * rate) + 1;
  const v = measuredDistance(course) / dur;
  const cols = {
    x: new Float32Array(n),
    y: new Float32Array(n),
    z: new Float32Array(n),
    heading: new Float32Array(n),
    sU: new Float32Array(n),
    flags: new Uint8Array(n),
  };
  const p = createTrackPoint();
  for (let k = 0; k < n; k++) {
    const sU = course.startS + v * Math.min(dur, k / rate);
    track.sampleAt(track.wrapS(sU), p);
    cols.x[k] = p.x;
    cols.y[k] = p.y;
    cols.z[k] = p.z;
    cols.heading[k] = p.psi;
    cols.sU[k] = sU;
  }
  const g = GhostPlayer.fromArrays({ courseId: course.id, courseVersion: course.version }, rate, cols);
  return g ? encodeTopGhost(g) : null;
}

export function createMockBackend(courses: readonly CourseDef[]): MemoryBackend {
  const b = new MemoryBackend({ uid: 'mock-you', rules: ONLINE_RULES, readRules: LB_READ_RULES, ...mockNetOptions() });
  const boards = boardConfigs(courses);
  const lb: Record<string, Record<string, Record<string, unknown>>> = {};
  const rand = lcg(20261213);
  const day = 86_400_000;
  const base = Date.now() - 20 * day;
  for (const [key, cfg] of Object.entries(boards)) {
    lb[key] = {};
    for (const mode of GAME_MODES) {
      const entries: Record<string, unknown> = {};
      for (let i = 0; i < MOCK_ENTRIES; i++) {
        // spread between 1.25 · minMs and 0.75 · maxMs; a couple of exact ties
        const lo = cfg.minMs * 1.25;
        const hi = Math.max(lo + 1000, cfg.maxMs * 0.75);
        const t = i === 5 ? (entries['mock-04'] as { timeMs: number }).timeMs : Math.round(lo + (hi - lo) * rand());
        entries[`mock-${String(i).padStart(2, '0')}`] = {
          name: `${MOCK_NAMES[i % MOCK_NAMES.length]}${i >= MOCK_NAMES.length ? i : ''}`,
          timeMs: t,
          at: Math.round(base + rand() * 19 * day),
          appVersion: 'mock',
          input: rand() < 0.3 ? 'touch' : 'kb',
          mp: false,
        };
      }
      lb[key][mode] = entries;
    }
  }
  // the #1 ghost of every board × mode (SPEC 15.11)
  const ghosts: Record<string, Record<string, unknown>> = {};
  for (const c of courses) {
    const key = courseBoardKey(c);
    if (!lb[key]) continue;
    const track = Track.fromSource(c);
    ghosts[key] = {};
    for (const mode of GAME_MODES) {
      const top = Object.entries(lb[key][mode]).sort(([, a], [, b]) => (a as { timeMs: number }).timeMs - (b as { timeMs: number }).timeMs)[0];
      if (!top) continue;
      const [uid, e] = top as [string, { name: string; timeMs: number; at: number }];
      const data = mockTopGhostData(c, e.timeMs, track);
      if (data) ghosts[key][mode] = { uid, name: e.name, timeMs: e.timeMs, at: e.at, data };
    }
  }
  // v1.9: the rows' runs and skins
  const runs: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const c of courses) {
    const key = courseBoardKey(c);
    if (!lb[key]) continue;
    const track = Track.fromSource(c);
    runs[key] = {};
    for (const mode of GAME_MODES) {
      runs[key][mode] = {};
      const sorted = Object.entries(lb[key][mode]).sort(([, a], [, b]) => (a as { timeMs: number }).timeMs - (b as { timeMs: number }).timeMs);
      sorted.forEach(([uid, raw], i) => {
        const e = raw as { timeMs: number; at: number; rp?: number; sk?: string };
        if (i % MOCK_OLD_EVERY === MOCK_OLD_EVERY - 1) return; // old record
        const skin = SKIN_IDS[(i * 7 + uid.length) % SKIN_IDS.length];
        e.sk = skin;
        if (i >= MOCK_RUNS) return;
        const data = mockTopGhostData(c, e.timeMs, track);
        if (!data) return;
        e.rp = e.timeMs;
        runs[key][mode][uid] = { timeMs: e.timeMs, at: e.at, fmt: RUNS.FORMAT, data, skin };
      });
    }
  }
  b.db.root = { v1: { config: { boards }, lb, ghosts, runs } };
  return b;
}
