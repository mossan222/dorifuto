// Ranking reads and the RESULT flow (SPEC 15.6 / 15.7).
//   - rankRows: top list → best row per player name (trim / case-insensitive) → rows with tied ranks
//     (1, 2, 2, 4), ties shown by `at` (earlier first)
//   - RankingClient: top RANK_TOP_N per board (RANK_CACHE_TTL memory cache, kept for the offline view) and
//     the own rank (in the top list, else count of faster entries + 1, `1000+` at RANK_COUNT_CAP)
//   - RankingService: RESULT → eligibility → validation → queue → flush → own rank, as a view for the
//     RESULT ONLINE line; start-up sync of the own records; flush whenever the service comes online
import { RANK } from '../../config/online';
import { isSkinId, type SkinId } from '../../config/skins';
import type { CourseDef } from '../../courses/CourseTypes';
import type { GameMode } from '../../gameplay/GameMode';
import type { RunOutcome } from '../../save/SaveStore';
import type { FailReason } from '../backend/Backend';
import type { OnlineService } from '../OnlineService';
import type { InputKind, OnlineStore } from '../OnlineStore';
import { boardConfig, courseBoardKey, sectorDistances } from './boardKey';
import { rankEligible, type RankFlags } from './eligibility';
import { lbPath, SubmitQueue, type LbEntry } from './submitQueue';
import { validateRun } from './validate';

export interface RankRow {
  uid: string;
  name: string;
  timeMs: number;
  at: number;
  rank: number;
  me: boolean;
  /** v1.9: a replay of this record is stored (lb `rp` === timeMs; old records: false). */
  hasRun: boolean;
  /** v1.9: the record's skin (lb `sk`; null = old record / unknown id). */
  skin: SkinId | null;
}

/** v1.9: the lb entry's run flag matches its time (a newer record without its run yet: false). */
export const entryHasRun = (e: Partial<LbEntry> | null | undefined): boolean =>
  !!e && typeof e.timeMs === 'number' && e.rp === e.timeMs;

/** Same-player key for display dedupe: trimmed, case-insensitive name (no / blank name → per uid). */
export function nameKey(name: unknown, uid: string): string {
  const n = typeof name === 'string' ? name.trim().toLowerCase() : '';
  return n ? `n:${n}` : `u:${uid}`;
}

/**
 * Sort by timeMs then `at`, keep only the best row per name (nameKey: one player on several devices),
 * then rank; equal times share the rank (1, 2, 2, 4). A kept row is `me` when its name group holds
 * myUid, or (no such group) when its name equals myName.
 */
export function rankRows(entries: ReadonlyArray<[string, Partial<LbEntry>]>, myUid: string | null, myName: string | null = null): RankRow[] {
  const sorted = entries
    .filter(([, e]) => typeof e?.timeMs === 'number')
    .map(([uid, e]) => ({
      uid,
      name: typeof e.name === 'string' ? e.name : '???',
      timeMs: e.timeMs as number,
      at: typeof e.at === 'number' ? e.at : 0,
      rank: 0,
      me: uid === myUid,
      key: nameKey(e.name, uid),
      hasRun: entryHasRun(e),
      skin: isSkinId(e.sk) ? e.sk : null,
    }))
    .sort((a, b) => a.timeMs - b.timeMs || a.at - b.at);
  const best = new Map<string, (typeof sorted)[number]>();
  for (const r of sorted) {
    const kept = best.get(r.key);
    if (!kept) best.set(r.key, r);
    else if (r.me) kept.me = true; // own uid hidden behind a faster same-name record
  }
  const rows: RankRow[] = [...best.values()].map((r) => ({
    uid: r.uid,
    name: r.name,
    timeMs: r.timeMs,
    at: r.at,
    rank: 0,
    me: r.me,
    hasRun: r.hasRun,
    skin: r.skin,
  }));
  if (myName !== null && !rows.some((r) => r.me)) {
    const k = nameKey(myName, '');
    const same = rows.find((r) => nameKey(r.name, r.uid) === k);
    if (same && k !== 'u:') same.me = true;
  }
  rows.forEach((r, i) => {
    r.rank = i > 0 && rows[i - 1].timeMs === r.timeMs ? rows[i - 1].rank : i + 1;
  });
  return rows;
}

/** Own rank from the number of strictly faster entries (capped query): `24`, or `1000+` at the cap. */
export function rankLabel(fasterCount: number, cap: number = RANK.RANK_COUNT_CAP): string {
  return fasterCount >= cap ? `${cap}+` : String(fasterCount + 1);
}

export interface BoardView {
  rows: RankRow[];
  /** Own rank label (null = no own record). */
  myRank: string | null;
  myBestMs: number | null;
  /** v1.9: the own lb entry (this uid) has a stored run (for the clean-up when out of the top). */
  myHasRun: boolean;
  /** When the list was read (ms, local clock). */
  fetchedAt: number;
}

export type BoardResult = { ok: true; view: BoardView } | { ok: false; reason: FailReason; cached: BoardView | null };

export class RankingClient {
  private readonly cache = new Map<string, BoardView>();
  /** Keys whose cache must be re-read (after an own submission). */
  private readonly stale = new Set<string>();

  constructor(
    private readonly online: OnlineService,
    private readonly store: OnlineStore,
    private readonly now: () => number = Date.now,
  ) {}

  private key(board: string, mode: GameMode): string {
    return `${board}/${mode}`;
  }

  cached(board: string, mode: GameMode): BoardView | null {
    return this.cache.get(this.key(board, mode)) ?? null;
  }

  invalidate(board: string, mode: GameMode): void {
    this.stale.add(this.key(board, mode));
  }

  async board(board: string, mode: GameMode, force = false): Promise<BoardResult> {
    const k = this.key(board, mode);
    const hit = this.cache.get(k) ?? null;
    if (hit && !force && !this.stale.has(k) && this.now() - hit.fetchedAt < RANK.RANK_CACHE_TTL) return { ok: true, view: hit };
    const path = `/v1/lb/${board}/${mode}`;
    const top = await this.online.run((b) => b.queryOrdered<Partial<LbEntry>>(path, 'timeMs', { limitFirst: RANK.RANK_TOP_N }));
    if (!top.ok) return { ok: false, reason: top.reason, cached: hit };
    const uid = this.online.uid;
    const myName = this.store.get().name ?? null;
    const rows = rankRows(top.value, uid, myName);
    const mine = rows.find((r) => r.me) ?? null;
    let myRank: string | null = mine ? String(mine.rank) : null;
    let myBestMs: number | null = mine ? mine.timeMs : null;
    const ownTop = uid ? top.value.find(([u]) => u === uid) : undefined;
    let myHasRun = ownTop ? entryHasRun(ownTop[1]) : false;
    if (!mine) {
      const known = this.store.get().onlineBest[board]?.[mode];
      if (known !== undefined && uid) {
        // the own record (may be newer than the cache of onlineBest)
        const own = await this.online.run((b) => b.get<Partial<LbEntry>>(lbPath(board, mode, uid)));
        const t = own.ok && own.value && typeof own.value.timeMs === 'number' ? own.value.timeMs : own.ok ? null : known;
        if (own.ok) myHasRun = entryHasRun(own.value);
        if (t !== null) {
          myBestMs = t;
          const faster = await this.online.run((b) =>
            b.queryOrdered<Partial<LbEntry>>(path, 'timeMs', { endBefore: t, limitFirst: RANK.RANK_COUNT_CAP }),
          );
          if (faster.ok) {
            // faster distinct names (same dedupe as the list; own name excluded)
            const names = new Set(faster.value.map(([u, e]) => nameKey(e?.name, u)));
            if (myName !== null) names.delete(nameKey(myName, uid));
            myRank = rankLabel(faster.value.length >= RANK.RANK_COUNT_CAP ? RANK.RANK_COUNT_CAP : names.size);
          }
        }
      }
    }
    const view: BoardView = { rows, myRank, myBestMs, myHasRun, fetchedAt: this.now() };
    this.cache.set(k, view);
    this.stale.delete(k);
    return { ok: true, view };
  }
}

/** RESULT ONLINE line (SPEC 15.7). */
export type ResultOnlineView =
  | { kind: 'ineligible'; reason: string }
  | { kind: 'noName' }
  | { kind: 'sending' }
  /** queued: this run waits in the queue (sent on reconnect). */
  | { kind: 'offline'; queued: boolean }
  | { kind: 'ranked'; rank: string | null; improved: boolean; bestMs: number | null }
  | { kind: 'error' };

export interface FinishedRun {
  course: CourseDef;
  mode: GameMode;
  outcome: RunOutcome;
  timeMs: number;
  splitsMs: readonly number[];
  input: InputKind;
  /** A room race goal (SPEC 16.9: ranked like a solo run, flagged mp). */
  mp?: boolean;
  /** v1.9: the skin it was driven with (lb `sk`). */
  skin?: SkinId;
}

export class RankingService {
  readonly queue: SubmitQueue;
  readonly client: RankingClient;
  private readonly boards: string[];
  private synced = false;
  /** Bumped per run: a late answer for an older run never overwrites the current view. */
  private runSeq = 0;

  constructor(
    private readonly online: OnlineService,
    private readonly store: OnlineStore,
    courses: readonly CourseDef[],
    private readonly appVersion: string,
    private readonly log: (msg: string, e?: unknown) => void = () => {},
  ) {
    this.queue = new SubmitQueue(store, online, log);
    this.client = new RankingClient(online, store);
    this.boards = courses.map(courseBoardKey);
    this.queue.dropStale(new Set(this.boards));
    online.onStatus((s) => {
      if (s === 'online') void this.onOnline();
    });
  }

  /** Every time the service comes online: sync the own records once per session, then flush. */
  private async onOnline(): Promise<void> {
    try {
      if (!this.synced) this.synced = await this.queue.syncBest(this.boards);
      await this.queue.flush();
    } catch (e) {
      this.log('online sync', e);
    }
  }

  /** Board keys of the current courses. */
  get boardKeys(): readonly string[] {
    return this.boards;
  }

  /**
   * RESULT entered: decide, queue and send, reporting each step through onView. Never rejects.
   * Non-goal runs (DNF) show nothing (onView not called).
   */
  async onRunFinished(run: FinishedRun, flags: RankFlags, onView: (v: ResultOnlineView) => void): Promise<void> {
    const seq = ++this.runSeq;
    const show = (v: ResultOnlineView) => {
      if (seq === this.runSeq) onView(v);
    };
    try {
      if (run.outcome !== 'goal') return;
      const c = run.course;
      const el = rankEligible({ outcome: run.outcome, courseVersion: c.version }, c.version, flags);
      if (!el.ok) {
        show({ kind: 'ineligible', reason: el.reason });
        return;
      }
      const board = courseBoardKey(c);
      const v = validateRun(run, boardConfig(c), sectorDistances(c));
      if (!v.ok) {
        this.log(`validateRun NG (${v.reason})`, run);
        show({ kind: 'ineligible', reason: '記録の検証エラー' });
        return;
      }
      const improved = this.queue.offer(board, run.mode, {
        timeMs: run.timeMs,
        splitsMs: [...run.splitsMs],
        appVersion: this.appVersion,
        input: run.input,
        mp: run.mp ?? false,
        ...(run.skin ? { skin: run.skin } : {}),
      });
      if (!this.store.get().name) {
        show({ kind: 'noName' });
        return;
      }
      show({ kind: 'sending' });
      if (improved || this.queue.hasPending(board, run.mode)) {
        if (this.online.status === 'idle') await this.online.connect();
        const outs = await this.queue.flush();
        const o = outs.find((x) => x.board === board && x.mode === run.mode);
        if (!o || o.kind === 'kept') {
          show(this.online.status === 'error' ? { kind: 'error' } : { kind: 'offline', queued: true });
          return;
        }
        this.client.invalidate(board, run.mode);
        const r = await this.client.board(board, run.mode, true);
        const sentThis = o.kind === 'sent' && o.timeMs === run.timeMs;
        show({ kind: 'ranked', rank: r.ok ? r.view.myRank : null, improved: sentThis, bestMs: r.ok ? r.view.myBestMs : o.kind === 'sent' ? o.timeMs : o.serverMs });
        return;
      }
      // not faster than the own server record: show the current rank
      const r = await this.client.board(board, run.mode, true);
      if (!r.ok) {
        show(r.reason === 'error' || r.reason === 'denied' ? { kind: 'error' } : { kind: 'offline', queued: false });
        return;
      }
      show({ kind: 'ranked', rank: r.view.myRank, improved: false, bestMs: r.view.myBestMs ?? this.store.get().onlineBest[board]?.[run.mode] ?? null });
    } catch (e) {
      this.log('onRunFinished', e);
      show({ kind: 'error' });
    }
  }
}
