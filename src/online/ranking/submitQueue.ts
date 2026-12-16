// Record submission queue (SPEC 15.6): at most one pending run (the fastest) per board × mode, kept in
// localStorage until the server takes it. flush() sends each pending run:
//   ok                → onlineBest = timeMs, pending removed
//   PERMISSION_DENIED → (server record faster / 15 s limit / rule NG) get the server record, sync
//                       onlineBest, pending removed
//   offline / error   → pending kept (flush runs again when the service comes online)
import type { GameMode } from '../../gameplay/GameMode';
import { GAME_MODES } from '../../gameplay/GameMode';
import { SERVER_TIMESTAMP } from '../backend/Backend';
import type { OnlineService } from '../OnlineService';
import type { OnlineStore, PendingEntry } from '../OnlineStore';

/** An entry of /v1/lb/{board}/{mode}/{uid} (SPEC 15.5). */
export interface LbEntry {
  name: string;
  timeMs: number;
  splitsMs?: number[] | Record<string, number>;
  at: number;
  appVersion: string;
  input?: 'kb' | 'touch' | 'pad';
  mp?: boolean;
  /** v1.9: timeMs of the run stored at /v1/runs (= timeMs: this record has a replay). */
  rp?: number;
  /** v1.9: skin id of the run. */
  sk?: string;
}

export type FlushOutcome =
  | { board: string; mode: GameMode; kind: 'sent'; timeMs: number }
  | { board: string; mode: GameMode; kind: 'rejected'; serverMs: number | null }
  | { board: string; mode: GameMode; kind: 'kept' };

export const lbPath = (board: string, mode: GameMode, uid: string): string => `/v1/lb/${board}/${mode}/${uid}`;

/** The rules cap appVersion at 24 characters. */
const clipVersion = (v: string): string => v.slice(0, 24);

export class SubmitQueue {
  private flushing: Promise<FlushOutcome[]> | null = null;

  constructor(
    private readonly store: OnlineStore,
    private readonly online: OnlineService,
    private readonly log: (msg: string, e?: unknown) => void = () => {},
  ) {}

  /**
   * Queue a ranked run when it beats the known server record (or none is known) and any pending one.
   * Returns true when this run is now the pending one.
   */
  offer(board: string, mode: GameMode, e: PendingEntry): boolean {
    const d = this.store.get();
    const best = d.onlineBest[board]?.[mode];
    if (best !== undefined && e.timeMs >= best) return false;
    const pend = d.pending[board]?.[mode];
    if (pend && pend.timeMs <= e.timeMs) return false;
    this.store.mutate((s) => {
      (s.pending[board] ??= {})[mode] = { ...e, splitsMs: [...e.splitsMs] };
    });
    return true;
  }

  /** Pending runs of boards that no longer exist (course version changed) are dropped. */
  dropStale(validBoards: ReadonlySet<string>): void {
    const stale = Object.keys(this.store.get().pending).filter((b) => !validBoards.has(b));
    if (stale.length === 0) return;
    this.store.mutate((s) => {
      for (const b of stale) delete s.pending[b];
    });
  }

  hasPending(board: string, mode: GameMode): boolean {
    return this.store.get().pending[board]?.[mode] !== undefined;
  }

  /** Send every pending run (one flush at a time; the name is required). */
  flush(): Promise<FlushOutcome[]> {
    this.flushing ??= this.doFlush().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async doFlush(): Promise<FlushOutcome[]> {
    const out: FlushOutcome[] = [];
    const name = this.store.get().name;
    const st = this.online.status;
    if (!name || st === 'disabled' || st === 'offline' || st === 'error') return out;
    const jobs: Array<[string, GameMode, PendingEntry]> = [];
    for (const [board, modes] of Object.entries(this.store.get().pending)) {
      for (const mode of GAME_MODES) {
        const e = modes[mode];
        if (e) jobs.push([board, mode, e]);
      }
    }
    for (const [board, mode, e] of jobs) {
      const entry = {
        name,
        timeMs: e.timeMs,
        splitsMs: e.splitsMs,
        at: SERVER_TIMESTAMP,
        appVersion: clipVersion(e.appVersion),
        input: e.input,
        mp: e.mp,
        ...(e.skin ? { sk: e.skin } : {}),
      };
      const r = await this.online.run((b) => b.set(lbPath(board, mode, this.online.uid ?? ''), entry));
      if (r.ok) {
        this.store.mutate((s) => {
          (s.onlineBest[board] ??= {})[mode] = e.timeMs;
          this.removePending(s.pending, board, mode, e.timeMs);
        });
        out.push({ board, mode, kind: 'sent', timeMs: e.timeMs });
      } else if (r.reason === 'denied') {
        const g = await this.online.run((b) => b.get<LbEntry>(lbPath(board, mode, this.online.uid ?? '')));
        const serverMs = g.ok && g.value && typeof g.value.timeMs === 'number' ? g.value.timeMs : null;
        this.log(`submit denied ${board}/${mode} ${e.timeMs} (server ${serverMs})`);
        this.store.mutate((s) => {
          if (serverMs !== null) (s.onlineBest[board] ??= {})[mode] = serverMs;
          this.removePending(s.pending, board, mode, e.timeMs);
        });
        out.push({ board, mode, kind: 'rejected', serverMs });
      } else {
        out.push({ board, mode, kind: 'kept' });
        if (r.reason === 'offline' || r.reason === 'timeout' || r.reason === 'disabled') break; // the rest would fail too
      }
    }
    return out;
  }

  /** Remove the pending run that was just handled (a faster one queued meanwhile stays). */
  private removePending(p: Record<string, Partial<Record<GameMode, PendingEntry>>>, board: string, mode: GameMode, timeMs: number): void {
    const cur = p[board]?.[mode];
    if (!cur || cur.timeMs !== timeMs) return;
    delete p[board][mode];
    if (Object.keys(p[board]).length === 0) delete p[board];
  }

  /** Read the own records of the given boards (SPEC 15.6 起動時) into onlineBest. false = failed. */
  async syncBest(boards: readonly string[]): Promise<boolean> {
    let all = true;
    for (const board of boards) {
      for (const mode of GAME_MODES) {
        const g = await this.online.run((b) => b.get<LbEntry>(lbPath(board, mode, this.online.uid ?? '')));
        if (!g.ok) {
          all = false;
          if (g.reason === 'offline' || g.reason === 'timeout' || g.reason === 'disabled') return false;
          continue;
        }
        const t = g.value && typeof g.value.timeMs === 'number' ? g.value.timeMs : undefined;
        this.store.mutate((s) => {
          if (t === undefined) {
            if (s.onlineBest[board]) delete s.onlineBest[board][mode];
          } else (s.onlineBest[board] ??= {})[mode] = t;
        });
      }
    }
    if (all) this.store.mutate((s) => (s.lastSync = Date.now()));
    return all;
  }
}
