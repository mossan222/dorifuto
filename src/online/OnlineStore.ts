// Online data in localStorage `hda.v1.online` (SPEC 15.4 / 15.6), separate from SaveStore:
//   name, pending[board][mode] (fastest unsent run), onlineBest[board][mode] (own server record), lastSync.
// Storage exceptions and broken JSON are swallowed: the store keeps working from memory (same as 5.6).
import { ONLINE } from '../config/online';
import { isSkinId, type SkinId } from '../config/skins';
import type { GameMode } from '../gameplay/GameMode';
import type { StorageLike } from '../save/SaveStore';

export type InputKind = 'kb' | 'touch' | 'pad';

/** A run waiting to be sent (SPEC 15.6). */
export interface PendingEntry {
  timeMs: number;
  splitsMs: number[];
  appVersion: string;
  input: InputKind;
  mp: boolean;
  /** v1.9: the skin the run was driven with (lb `sk`, docs/SPEC_RANKING_REPLAYS.md Q5). */
  skin?: SkinId;
}

export interface OnlineData {
  name: string | null;
  /** The first-time name dialog was shown (skipped or not). */
  namePrompted: boolean;
  /** Last name change (ms, local clock), for NAME_CHANGE_COOLDOWN. */
  nameChangedAt: number;
  pending: Record<string, Partial<Record<GameMode, PendingEntry>>>;
  onlineBest: Record<string, Partial<Record<GameMode, number>>>;
  /** Last successful sync of onlineBest (ms). */
  lastSync: number;
}

export function emptyOnlineData(): OnlineData {
  return { name: null, namePrompted: false, nameChangedAt: 0, pending: {}, onlineBest: {}, lastSync: 0 };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function sanitize(raw: unknown): OnlineData {
  const d = emptyOnlineData();
  if (!isObj(raw)) return d;
  if (typeof raw.name === 'string' && raw.name) d.name = raw.name;
  d.namePrompted = raw.namePrompted === true;
  if (typeof raw.nameChangedAt === 'number') d.nameChangedAt = raw.nameChangedAt;
  if (typeof raw.lastSync === 'number') d.lastSync = raw.lastSync;
  if (isObj(raw.pending)) {
    for (const [b, modes] of Object.entries(raw.pending)) {
      if (!isObj(modes)) continue;
      for (const [m, e] of Object.entries(modes)) {
        if ((m !== 'timeattack' && m !== 'survival') || !isObj(e)) continue;
        if (typeof e.timeMs !== 'number' || !Array.isArray(e.splitsMs)) continue;
        (d.pending[b] ??= {})[m] = {
          timeMs: e.timeMs,
          splitsMs: e.splitsMs.filter((x): x is number => typeof x === 'number'),
          appVersion: typeof e.appVersion === 'string' ? e.appVersion : 'dev',
          input: e.input === 'touch' || e.input === 'pad' ? e.input : 'kb',
          mp: e.mp === true,
          ...(isSkinId(e.skin) ? { skin: e.skin } : {}),
        };
      }
    }
  }
  if (isObj(raw.onlineBest)) {
    for (const [b, modes] of Object.entries(raw.onlineBest)) {
      if (!isObj(modes)) continue;
      for (const [m, t] of Object.entries(modes)) {
        if ((m === 'timeattack' || m === 'survival') && typeof t === 'number') (d.onlineBest[b] ??= {})[m] = t;
      }
    }
  }
  return d;
}

export class OnlineStore {
  private data: OnlineData;

  constructor(private readonly storage: StorageLike | null = defaultStorage()) {
    let raw: unknown = null;
    try {
      const s = storage?.getItem(ONLINE.STORAGE_KEY);
      raw = s ? JSON.parse(s) : null;
    } catch {
      raw = null;
    }
    this.data = sanitize(raw);
  }

  get(): Readonly<OnlineData> {
    return this.data;
  }

  /** Change and save (a failed write keeps the memory copy). */
  mutate(fn: (d: OnlineData) => void): void {
    fn(this.data);
    try {
      this.storage?.setItem(ONLINE.STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      /* quota / private mode: memory only */
    }
  }
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}
