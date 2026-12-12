// Race order (SPEC 16.8) and the end of a room race (SPEC 16.9). Pure TS.
//   order: ① goal (timeMs ascending) → ② running (sU descending) → ③ crash / courseOut / retired / dnf
//   (sU at the end, descending) → ④ disconnected. Ties: slot order.
import type { MpOutcome } from './StateCodec';

export type StandingStatus = MpOutcome | 'disconnected';

export interface StandingInput {
  uid: string;
  slot: number;
  status: StandingStatus;
  /** Goal time (ms) for 'goal', else null. */
  timeMs: number | null;
  /** Progress: live (running) or at the end. */
  sU: number;
}

export interface Standing extends StandingInput {
  /** 1-based. */
  rank: number;
}

function group(s: StandingStatus): number {
  if (s === 'goal') return 0;
  if (s === 'running') return 1;
  if (s === 'disconnected') return 3;
  return 2;
}

export function compareStandings(a: StandingInput, b: StandingInput): number {
  const ga = group(a.status);
  const gb = group(b.status);
  if (ga !== gb) return ga - gb;
  if (ga === 0) {
    const d = (a.timeMs ?? Number.POSITIVE_INFINITY) - (b.timeMs ?? Number.POSITIVE_INFINITY);
    if (d !== 0) return d;
  } else if (ga !== 3 && b.sU !== a.sU) return b.sU - a.sU;
  return a.slot - b.slot;
}

/** Sorted with ranks; equal goal times share a rank ("1, 1, 3"). */
export function standings(entries: readonly StandingInput[]): Standing[] {
  const sorted = [...entries].sort(compareStandings);
  const out: Standing[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    const prev = out[i - 1];
    const tie = prev && prev.status === 'goal' && e.status === 'goal' && prev.timeMs === e.timeMs;
    out.push({ ...e, rank: tie ? prev.rank : i + 1 });
  }
  return out;
}

/** A result as stored in /rooms/{code}/results/{round}/{uid} (SPEC 16.3). */
export interface RoomResult {
  outcome: Exclude<MpOutcome, 'running'> | 'disconnected';
  timeMs: number | null;
  sU: number;
  at?: number;
}

export interface RaceEndInput {
  /** uids of the round's racers (those who were in the room at START) and whether each is connected now. */
  racers: ReadonlyArray<{ uid: string; connected: boolean }>;
  results: Readonly<Record<string, RoomResult>>;
  startAt: number;
  /** s (the course time limit). */
  timeLimit: number;
  /** s after the time limit. */
  grace: number;
  now: number;
}

/**
 * The race is over (every client decides on its own and gets the same answer, SPEC 16.9): every connected
 * racer has a result, or startAt + (timeLimit + grace) has passed.
 */
export function raceOver(i: RaceEndInput): boolean {
  if (i.now >= i.startAt + (i.timeLimit + i.grace) * 1000) return true;
  return i.racers.every((r) => !r.connected || i.results[r.uid] !== undefined);
}

/** Final results: missing ones are 'disconnected' (not connected) or 'dnf'. */
export function finalResults(i: RaceEndInput): Record<string, RoomResult> {
  const out: Record<string, RoomResult> = {};
  for (const r of i.racers) {
    const res = i.results[r.uid];
    if (res) out[r.uid] = res;
    else out[r.uid] = { outcome: r.connected ? 'dnf' : 'disconnected', timeMs: null, sU: 0 };
  }
  return out;
}
