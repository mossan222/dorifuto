// Online ranking overlay (SPEC 15.7): ◀ course ▶, mode tabs, top RANK_TOP_N (own row highlighted, own rank
// below when outside the top), and the states: loading (spinner after RANK_SPINNER_DELAY), offline (cached
// list + last read time), error [再試行], empty, no name [名前を登録してランキングに参加].
// Keys: ← → course, ↑ ↓ / M mode, R refresh, Esc / L close. Everything is tappable; the list scrolls.
import { RANK } from '../config/online';
import { MODE } from '../config/mode';
import { GAME_MODES, otherMode, type GameMode } from '../gameplay/GameMode';
import type { BoardResult, BoardView } from '../online/ranking/Ranking';
import { actionButton, el } from './dom';
import { fmtTime } from './format';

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
}

const HTML_ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => HTML_ESC[c]);

const two = (n: number) => String(n).padStart(2, '0');
/** `12/10` */
export function fmtDay(at: number): string {
  const d = new Date(at);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
/** `12:03` */
export function fmtClock(at: number): string {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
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
    if (src.watchTop) this.topBtn = actionButton(bar, '👑 1位の走り <small>[Y]</small>', () => this.watchTop(), 'result-btn ranking-top');
    actionButton(bar, '✕ 閉じる <small>[Esc]</small>', () => this.close());
    el(box, 'select-help', '← → コース　↑ ↓ / M モード');
    this.root.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === this.root) this.close();
    });
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  get open(): boolean {
    return !this.root.classList.contains('hidden');
  }

  show(courseIndex: number, mode: GameMode): void {
    this.course = courseIndex;
    this.mode = mode;
    this.root.classList.remove('hidden');
    this.load(false);
  }

  close(): void {
    this.seq++;
    this.stopSpinner();
    this.root.classList.add('hidden');
  }

  /** Re-read the name state (after the dialog) and the list. */
  refresh(force = false): void {
    if (this.open) this.load(force);
  }

  handle(input: { wasPressed(code: string): boolean }): void {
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

  private step(dir: -1 | 1): void {
    const n = this.src.courseNames.length;
    this.course = (((this.course + dir) % n) + n) % n;
    this.load(false);
  }

  private setMode(m: GameMode): void {
    if (m === this.mode) return;
    this.mode = m;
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
      this.renderView(r.view);
      return;
    }
    const offline = r.reason === 'offline' || r.reason === 'timeout';
    if (offline && r.cached) {
      this.renderView(r.cached);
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

  private renderView(v: BoardView): void {
    if (v.rows.length === 0) {
      this.stateEl.textContent = 'まだ記録がありません';
    }
    const row = (rank: string, name: string, ms: number, at: number | null, me: boolean) =>
      `<div class="ranking-row${me ? ' me' : ''}"><span class="rk mono">${me ? '▶' : ''}${rank}</span><span class="nm">${escapeHtml(name)}${me ? '<small>（YOU）</small>' : ''}</span><span class="tm mono">${fmtTime(ms / 1000)}</span><span class="dt mono">${at === null ? '' : fmtDay(at)}</span></div>`;
    let html = v.rows.map((r) => row(String(r.rank), r.name, r.timeMs, r.at, r.me)).join('');
    const inTop = v.rows.some((r) => r.me);
    if (!inTop && v.myRank !== null && v.myBestMs !== null) {
      html += `<div class="ranking-sep"></div>${row(v.myRank, this.src.myName() ?? 'あなた', v.myBestMs, null, true)}`;
    }
    this.list.innerHTML = html;
    this.meEl.textContent =
      v.myRank !== null && v.myBestMs !== null ? `あなた: ${v.myRank} 位　ベスト ${fmtTime(v.myBestMs / 1000)}` : 'あなた: 記録なし';
    this.list.querySelector('.ranking-row.me')?.scrollIntoView({ block: 'nearest' });
  }
}
