// The public room index /v1/lobbies/{code} (SPEC 16.15): what an entry holds, when a room is listed
// (public, waiting in the lobby, 1–3 players — the clients and the rules both keep this), and which entries
// a quick match tries first. Pure TS (Room.ts writes the entries, QuickMatch.ts reads them).
import { MP } from '../../config/mp';
import type { GameMode } from '../../gameplay/GameMode';
import { boardKey } from '../ranking/boardKey';

export const LOBBIES_PATH = '/v1/lobbies';

export interface LobbyEntry {
  course: string;
  mode: GameMode;
  /** Seats taken (1–3 while listed). */
  count: number;
  protocol: number;
  /** boardKey(course, courseVersion): a client with other course data skips the room. */
  boardKey: string;
  createdAt: number;
  updatedAt: number;
}

/** The index invariant: a room is listed only while public, waiting and not full. */
export function lobbyListed(visibility: string, state: string, count: number): boolean {
  return visibility === 'public' && state === 'lobby' && count >= 1 && count < MP.MP_MAX_PLAYERS;
}

export type LobbySkip = 'self' | 'bad' | 'protocol' | 'version' | 'count' | 'stale' | 'expired';

export interface PickOptions {
  /** Server time (ms). */
  now: number;
  protocol?: number;
  /** Local course data version (null = unknown course). */
  courseVersion(courseId: string): number | null;
  /** The own room (the lone host's rescan). */
  exclude?: string;
  /** Only rooms with at least this many players (the rescan looks for 2+). */
  minCount?: number;
}

export interface LobbyCandidate {
  code: string;
  entry: LobbyEntry;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The rooms a quick match tries, in order (SPEC 16.15 step 2): same protocol, same course data, 1–3
 * players, not stale, not expired; most players first (starts sooner), then the oldest. `skipped` says why
 * the others were left out (debug log).
 */
export function pickLobbies(rows: ReadonlyArray<[string, unknown]>, o: PickOptions): { list: LobbyCandidate[]; skipped: Array<{ code: string; reason: LobbySkip }> } {
  const list: LobbyCandidate[] = [];
  const skipped: Array<{ code: string; reason: LobbySkip }> = [];
  const protocol = o.protocol ?? MP.MP_PROTOCOL;
  for (const [code, raw] of rows) {
    const skip = (reason: LobbySkip) => skipped.push({ code, reason });
    if (code === o.exclude) {
      skip('self');
      continue;
    }
    if (!isObj(raw) || typeof raw.course !== 'string' || typeof raw.count !== 'number' || typeof raw.updatedAt !== 'number' || typeof raw.createdAt !== 'number') {
      skip('bad');
      continue;
    }
    const e = raw as unknown as LobbyEntry;
    if (e.protocol !== protocol) skip('protocol');
    else if (o.courseVersion(e.course) === null || e.boardKey !== boardKey(e.course, o.courseVersion(e.course)!)) skip('version');
    else if (e.count < Math.max(1, o.minCount ?? 1) || e.count >= MP.MP_MAX_PLAYERS) skip('count');
    else if (e.updatedAt < o.now - MP.LOBBY_STALE) skip('stale');
    else if (e.createdAt + MP.ROOM_TTL <= o.now) skip('expired');
    else list.push({ code, entry: e });
  }
  list.sort((a, b) => b.entry.count - a.entry.count || a.entry.createdAt - b.entry.createdAt || (a.code < b.code ? -1 : 1));
  return { list, skipped };
}

/** An index entry may be removed by anyone (SPEC 16.11): stale, or its room is no longer a public lobby. */
export function lobbyRemovable(entry: Pick<LobbyEntry, 'updatedAt'> | null, meta: { state?: string; visibility?: string } | null, now: number): boolean {
  if (!entry) return false;
  if (entry.updatedAt < now - MP.LOBBY_STALE) return true;
  return !meta || meta.state !== 'lobby' || meta.visibility !== 'public';
}
