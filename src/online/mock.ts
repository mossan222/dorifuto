// ?online=mock (SPEC 15.2 / 16.13): a MemoryBackend with the ranking rules, the board config and some
// made-up records, so the ranking UI works without Firebase. Data lives in this tab only.
import type { CourseDef } from '../courses/CourseTypes';
import { GAME_MODES } from '../gameplay/GameMode';
import { LB_RULES, MemoryBackend } from './backend/MemoryBackend';
import { boardConfigs } from './ranking/boardKey';

const MOCK_NAMES = ['KAZE', 'drift_king', 'ハチロク', 'NightRunner', '湾岸ミッドナイト', 'R-Spec', 'yuki', 'Turbo☆', 'SLIDE', 'ghost_rider', 'AE86', '首都高'];
const MOCK_LATENCY_MS = 250;
const MOCK_ENTRIES = 24;

/** Small deterministic PRNG (the mock list is the same on every load). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function createMockBackend(courses: readonly CourseDef[]): MemoryBackend {
  const b = new MemoryBackend({ uid: 'mock-you', latencyMs: MOCK_LATENCY_MS, rules: LB_RULES });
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
  b.db.root = { v1: { config: { boards }, lb } };
  return b;
}
