// Online ranking overlay (SPEC 15.7): ◀ course ▶, mode tabs, top RANK_TOP_N (own row highlighted, own rank
// below when outside the top), and the states: loading (spinner after RANK_SPINNER_DELAY), offline (cached
// list + last read time), error [再試行], empty, no name [名前を登録してランキングに参加].
// v1.9 (docs/SPEC_RANKING_REPLAYS.md 4.1): a skin chip and a ▶ column per row — ▶ reads that row's run and
// replays it (the panel closes, and reopens on the same course / mode / scroll position afterwards); rows
// without a stored run (old records) show a grey · that does nothing.
// Keys: ← → course, ↑ ↓ / M mode, R refresh, Y the #1's run, Tab / Shift+Tab row focus, Enter / P play the
// focused row, Esc / L close. Everything is tappable; the list scrolls.
import { RANK, RUNS } from '../config/online';
import { MODE } from '../config/mode';
import { GAME_MODES, otherMode, type GameMode } from '../gameplay/GameMode';
import type { BoardResult, BoardView, RankRow } from '../online/ranking/Ranking';
import { actionButton, el } from './dom';
import { fmtTime } from './format';
import { fmtClock, playCell, rankRowHtml, rowPlayState, watchFailIsFinal, watchFailText, type PlayState } from './rankingRows';

export { escapeHtml, fmtClock, fmtDay } from './rankingRows';

/** v1.9 ▶ outcome: 'ok' = the replay opened (the panel is closed); else why not. */
export type WatchRowResult = 'ok' | 'busy' | 'none' | 'stale' | 'broken' | 'disabled' | 'offline' | 'denied' | 'timeout' | 'error';

/** Where the panel was (reopened after a row replay). */
export interface RankingSnapshot {
  course: number;
  mode: GameMode;
  scrollTop: number;
}

export interface RankingPanelSource {
  courseNames: readonly string[];
  load(courseIndex: number, mode: GameMode, force: boolean): Promise<BoardResult>;
  hasName(): boolean;
  myName(): string | null;
  /** [名前を登録…] tapped. */
  registerName(): void;
  /** [再試行] after an error (skips a connection backoff). */
  retry(): Promise<void>;
  /** v1.8: replay the #1's run of course × mode (false: no #1 ghost / offline / cannot open now). */
  watchTop?(courseIndex: number, mode: GameMode): Promise<boolean>;
  /**
   * v1.9: replay a row's run (`valid()`: the panel still shows that list — check it before opening).
   * The source closes the panel when the replay opens.
   */
  watchRow?(courseIndex: number, mode: GameMode, row: RankRow, valid: () => boolean): Promise<WatchRowResult>;
  /** v1.9: the row's run is in memory (playable from the offline list). */
  rowCached?(courseIndex: number, mode: GameMode, row: RankRow): boolean;
  /** v1.9: the own row's run is on this device (playable without a stored run). */
  rowLocal?(courseIndex: number, mode: GameMode, row: RankRow): boolean;
}

export class RankingPanel {
  private root: HTMLDivElement;
  private courseEl: HTMLDivElement;
  private tabs = new Map<GameMode, HTMLDivElement>();
  private nameBar: HTMLDivElement;
  private stateEl: HTMLDivElement;
  private list: HTMLDivElement;
  private meEl: HTMLDivElement;
  private course = 0;
  private mode: GameMode = 'survival';
  private seq = 0;
  private spinner: ReturnType<typeof setTimeout> | null = null;
  private topBtn: HTMLDivElement | null = null;
  private topBusy = false;
  /** v1.9 rows on screen, the offline flag of that view, ▶ states. */
  private rows: RankRow[] = [];
  private offlineView = false;
  private busyRow = -1;
  private readonly failedRows = new Map<number, ReturnType<typeof setTimeout>>();
  private focusRow = -1;
  private restoreScroll: number | null = null;

  constructor(
    ui: HTMLElement,
    private readonly src: RankingPanelSource,
  ) {
    this.root = el(ui, 'menu-screen ranking-screen hidden');
    const box = el(this.root, 'menu-box ranking-box');
    el(box, 'menu-title ranking-title', 'ONLINE RANKING');
    const head = el(box, 'ranking-head');
    actionButton(head, '◀', () => this.step(-1), 'ranking-arrow');
    this.courseEl = el(head, 'ranking-course');
    actionButton(head, '▶', () => this.step(1), 'ranking-arrow');
    const tabs = el(head, 'ranking-modes');
    for (const m of GAME_MODES) this.tabs.set(m, actionButton(tabs, MODE.LABEL[m], () => this.setMode(m), `select-mode mode-${m}`));
    this.nameBar = actionButton(box, '名前を登録してランキングに参加', () => this.src.registerName(), 'ranking-name-btn hidden');
    this.stateEl = el(box, 'ranking-state');
    this.list = el(box, 'ranking-list allow-scroll');
    this.meEl = el(box, 'ranking-me mono');
    const bar = el(box, 'result-actions');
    actionButton(bar, '↻ 更新 <small>[R]</small>', () => this.load(true));
    if (src.watchTop) this.topBtn = actionButton(bar, '👑 <span class="ranking-top-label">1位の走り </span><small>[Y]</small>', () => this.watchTop(), 'result-btn ranking-top');
    actionButton(bar, '✕ 閉じる <small>[Esc]</small>', () => this.close());
    el(box, 'select-help', '← → コース　↑ ↓ / M モード　Tab / Enter 再生');
    this.root.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === this.root) this.close();
    });
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    // one handler for every ▶ (a scroll gesture produces no click, so the list stays scrollable)
    this.list.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement | null)?.closest?.('[data-i]') as HTMLElement | null;
      if (b) this.play(Number(b.dataset.i));
    });
    // Tab moves the row focus while the panel is open (not the page focus)
    document.addEventListener('keydown', (e) => {
      if (this.open && e.code === 'Tab') e.preventDefault();
    });
  }

  get open(): boolean {
    return !this.root.classList.contains('hidden');
  }

  /** `restore` (v1.9): the scroll position to come back to (after a row replay). */
  show(courseIndex: number, mode: GameMode, restore: { scrollTop: number } | null = null): void {
    this.course = courseIndex;
    this.mode = mode;
    this.restoreScroll = restore?.scrollTop ?? null;
    this.root.classList.remove('hidden');
    this.load(false);
  }

  /** Course, mode and scroll position now (v1.9: reopened after a row replay). */
  snapshot(): RankingSnapshot {
    return { course: this.course, mode: this.mode, scrollTop: this.list.scrollTop };
  }

  close(): void {
    this.seq++;
    this.stopSpinner();
    this.clearFailed();
    this.busyRow = -1;
    this.root.classList.add('hidden');
  }

  /** Re-read the name state (after the dialog) and the list. */
  refresh(force = false): void {
    if (this.open) this.load(force);
  }

  handle(input: { wasPressed(code: string): boolean; isHeld?(code: string): boolean }): void {
    if (input.wasPressed('Escape') || input.wasPressed('KeyL')) {
      this.close();
      return;
    }
    if (input.wasPressed('ArrowLeft') || input.wasPressed('KeyA')) this.step(-1);
    if (input.wasPressed('ArrowRight') || input.wasPressed('KeyD')) this.step(1);
    if (input.wasPressed('ArrowUp') || input.wasPressed('ArrowDown') || input.wasPressed('KeyW') || input.wasPressed('KeyS') || input.wasPressed('KeyM')) {
      this.setMode(otherMode(this.mode));
    }
    if (input.wasPressed('KeyR')) this.load(true);
    if (input.wasPressed('KeyY')) this.watchTop();
    if (input.wasPressed('Tab')) {
      const back = input.isHeld?.('ShiftLeft') || input.isHeld?.('ShiftRight');
      this.moveFocus(back ? -1 : 1);
    }
    if ((input.wasPressed('Enter') || input.wasPressed('KeyP')) && this.focusRow >= 0) this.play(this.focusRow);
  }

  /** v1.8 👑 1位の走り: fetch the #1 ghost and replay it (the panel closes); a note when there is none. */
  private watchTop(): void {
    const b = this.topBtn;
    if (!b || this.topBusy || !this.src.watchTop) return;
    this.topBusy = true;
    b.classList.add('busy');
    const seq = this.seq;
    void this.src
      .watchTop(this.course, this.mode)
      .catch(() => false)
      .then((ok) => {
        this.topBusy = false;
        b.classList.remove('busy');
        if (!ok && seq === this.seq && this.open) this.stateEl.textContent = '1 位の走りはまだありません';
      });
  }

  // ---- v1.9 row replays ----

  private playState(i: number): PlayState {
    const r = this.rows[i];
    if (!r) return 'off';
    return rowPlayState(r, {
      offline: this.offlineView,
      cached: this.src.rowCached?.(this.course, this.mode, r) ?? false,
      local: r.me && (this.src.rowLocal?.(this.course, this.mode, r) ?? false),
      busy: this.busyRow === i,
      failed: this.failedRows.has(i),
    });
  }

  /** Repaint one ▶ (no list rebuild: the scroll position and the focus stay). */
  private paint(i: number): void {
    const b = this.list.querySelector<HTMLElement>(`[data-i="${i}"]`);
    if (!b) return;
    const c = playCell(this.playState(i));
    b.className = c.cls;
    b.innerHTML = c.html;
    b.setAttribute('aria-disabled', String(c.disabled));
  }

  private clearFailed(): void {
    for (const t of this.failedRows.values()) clearTimeout(t);
    this.failedRows.clear();
  }

  private moveFocus(dir: 1 | -1): void {
    const n = this.rows.length;
    if (n === 0) return;
    const prev = this.focusRow;
    this.focusRow = prev < 0 ? (dir > 0 ? 0 : n - 1) : (prev + dir + n) % n;
    this.list.querySelector(`[data-row="${prev}"]`)?.classList.remove('focus');
    const row = this.list.querySelector(`[data-row="${this.focusRow}"]`);
    row?.classList.add('focus');
    row?.scrollIntoView({ block: 'nearest' });
  }

  /** ▶ of row i: read its run and replay it; a note in the state line when it cannot. */
  private play(i: number): void {
    const row = this.rows[i];
    if (!row || !this.src.watchRow || this.busyRow >= 0 || this.playState(i) !== 'play') return;
    const seq = this.seq;
    const valid = () => seq === this.seq && this.open;
    this.busyRow = i;
    this.list.classList.add('busy');
    this.paint(i);
    const slow = setTimeout(() => {
      if (valid()) this.stateEl.textContent = `${row.name} の走りを読込中…`;
    }, RANK.RANK_SPINNER_DELAY);
    void this.src
      .watchRow(this.course, this.mode, row, valid)
      .catch((): WatchRowResult => 'error')
      .then((r) => {
        clearTimeout(slow);
        if (!valid()) return; // the replay opened (panel closed) or the list changed
        this.busyRow = -1;
        this.list.classList.remove('busy');
        if (r === 'ok' || r === 'busy') {
          this.stateEl.textContent = '';
          this.paint(i);
          return;
        }
        this.stateEl.textContent = watchFailText(r, row.name);
        if (watchFailIsFinal(r)) {
          row.hasRun = false; // grey from now on
          this.paint(i);
          return;
        }
        if (r === 'error' || r === 'denied') {
          actionButton(this.stateEl, '再試行', () => {
            clearTimeout(this.failedRows.get(i));
            this.failedRows.delete(i);
            void this.src.retry().finally(() => this.play(i));
          }, 'ranking-retry');
        }
        this.failedRows.set(
          i,
          setTimeout(() => {
            this.failedRows.delete(i);
            if (valid()) this.paint(i);
          }, RUNS.ERROR_FLASH),
        );
        this.paint(i);
      });
  }

  private step(dir: -1 | 1): void {
    const n = this.src.courseNames.length;
    this.course = (((this.course + dir) % n) + n) % n;
    this.restoreScroll = null;
    this.load(false);
  }

  private setMode(m: GameMode): void {
    if (m === this.mode) return;
    this.mode = m;
    this.restoreScroll = null;
    this.load(false);
  }

  private stopSpinner(): void {
    if (this.spinner !== null) clearTimeout(this.spinner);
    this.spinner = null;
  }

  private load(force: boolean): void {
    const seq = ++this.seq;
    this.courseEl.textContent = this.src.courseNames[this.course] ?? '';
    for (const [m, t] of this.tabs) t.classList.toggle('sel', m === this.mode);
    this.nameBar.classList.toggle('hidden', this.src.hasName());
    this.stopSpinner();
    this.clearFailed();
    this.busyRow = -1;
    this.focusRow = -1;
    this.rows = [];
    this.list.classList.remove('busy');
    this.list.innerHTML = '';
    this.meEl.textContent = '';
    this.stateEl.textContent = '';
    this.spinner = setTimeout(() => {
      if (seq === this.seq) this.stateEl.innerHTML = '<span class="ranking-spin"></span> 読込中…';
    }, RANK.RANK_SPINNER_DELAY);
    void this.src
      .load(this.course, this.mode, force)
      .catch((): BoardResult => ({ ok: false, reason: 'error', cached: null }))
      .then((r) => {
        if (seq !== this.seq) return;
        this.stopSpinner();
        this.render(r);
      });
  }

  private render(r: BoardResult): void {
    this.stateEl.innerHTML = '';
    if (r.ok) {
      this.renderView(r.view, false);
      return;
    }
    const offline = r.reason === 'offline' || r.reason === 'timeout';
    if (offline && r.cached) {
      this.renderView(r.cached, true);
      this.stateEl.textContent = `オフライン（最終取得 ${fmtClock(r.cached.fetchedAt)}）`;
      return;
    }
    if (offline) {
      this.stateEl.textContent = 'オフライン — 接続できません';
      return;
    }
    this.stateEl.textContent = '取得できませんでした ';
    actionButton(this.stateEl, '再試行', () => {
      void this.src.retry().finally(() => this.load(true));
    }, 'ranking-retry');
  }

  private renderView(v: BoardView, offline: boolean): void {
    if (v.rows.length === 0) {
      this.stateEl.textContent = 'まだ記録がありません';
    }
    // rows are copied: a ▶ that finds no run greys its own copy only
    this.rows = v.rows.map((r) => ({ ...r }));
    this.offlineView = offline;
    let html = this.rows
      .map((r, i) => rankRowHtml(i, { rank: String(r.rank), name: r.name, timeMs: r.timeMs, at: r.at, me: r.me, skin: r.skin }, this.playState(i)))
      .join('');
    const inTop = v.rows.some((r) => r.me);
    if (!inTop && v.myRank !== null && v.myBestMs !== null) {
      html += `<div class="ranking-sep"></div>${rankRowHtml(-1, { rank: v.myRank, name: this.src.myName() ?? 'あなた', timeMs: v.myBestMs, at: null, me: true, skin: null }, 'off')}`;
    }
    this.list.innerHTML = html;
    this.meEl.textContent =
      v.myRank !== null && v.myBestMs !== null ? `あなた: ${v.myRank} 位　ベスト ${fmtTime(v.myBestMs / 1000)}` : 'あなた: 記録なし';
    if (this.restoreScroll !== null) {
      this.list.scrollTop = this.restoreScroll;
      this.restoreScroll = null;
    } else this.list.querySelector('.ranking-row.me')?.scrollIntoView({ block: 'nearest' });
  }
}
