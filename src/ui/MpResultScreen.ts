// MP_RESULT (SPEC 16.9, v1.3): the room race result over the scene.
//   RACE RESULT   MIDTOWN LOOP   SURVIVAL                     ROOM 1234
//   1  KAZE           0:48.20             🏁
//   2  YOU            0:49.97   +1.77     🏁   NEW RECORD!
//   3  drift_king     —         1,532 m   💥 CRASH
//   4  neko           —                   📶 切断
//   [Enter] 再戦（2/3 準備OK）   [L] ロビーへ（ホスト）   [Esc] 退出
// plus the ONLINE ranking line of the own goal (SPEC 15.7, mp: true) and, when the own connection was
// lost, 通信が切断されました（結果は暫定） with only the local result (SPEC 16.10).
import type { GameMode } from '../gameplay/GameMode';
import type { MpResultRow } from '../online/mp/MpSession';
import { actionButton, el, modeBadge } from './dom';
import { fmtTime } from './format';
import { esc, slotColor, STATUS_ICON } from './MpHud';

export interface MpResultHandlers {
  rematch(): void;
  lobby(): void;
  leave(): void;
}

export interface MpResultView {
  courseName: string;
  mode: GameMode;
  code: string;
  rows: readonly MpResultRow[];
  newRecord: boolean;
  provisional: boolean;
}

/** The parts that change while the screen is up (READY count, host, auto start). */
export interface MpResultLive {
  ready: number;
  total: number;
  myReady: boolean;
  isHost: boolean;
  /** s to the rematch auto start (null = not counting). */
  autoLeft: number | null;
  status: string | null;
}

const OUTCOME_LABEL: Record<MpResultRow['outcome'], string> = {
  goal: '',
  crash: 'CRASH',
  courseOut: 'COURSE OUT',
  retired: 'RETIRED',
  dnf: 'TIME UP',
  disconnected: '切断',
};

export function resultRowsHtml(rows: readonly MpResultRow[], newRecord: boolean): string {
  const win = rows.find((r) => r.outcome === 'goal' && r.timeMs !== null);
  return rows
    .map((r) => {
      const goal = r.outcome === 'goal' && r.timeMs !== null;
      const time = goal ? fmtTime(r.timeMs! / 1000) : '—';
      const diff = goal ? (win && r !== win && win.timeMs !== null ? `+${((r.timeMs! - win.timeMs) / 1000).toFixed(2)}` : '') : r.outcome === 'disconnected' ? '' : `${Math.round(r.dist).toLocaleString('en-US')} m`;
      const rec = r.me && goal && newRecord ? '<span class="result-rec">NEW RECORD!</span>' : '';
      return (
        `<tr class="${r.me ? 'me' : ''}${r.outcome === 'disconnected' ? ' off' : ''}">` +
        `<td class="mp-res-pos">${r.rank}</td>` +
        `<td class="mp-res-name"><span class="lobby-chip" style="background:${slotColor(r.slot, r.me)}"></span>${esc(r.name)}${r.me ? ' <small>(YOU)</small>' : ''}</td>` +
        `<td class="mono">${time}</td><td class="mono mp-res-diff">${diff}</td>` +
        `<td class="mp-res-state">${STATUS_ICON[r.outcome]} ${OUTCOME_LABEL[r.outcome]}${rec}</td></tr>`
      );
    })
    .join('');
}

export class MpResultScreen {
  private readonly root: HTMLDivElement;
  private readonly head: HTMLDivElement;
  private readonly table: HTMLTableElement;
  private readonly noteEl: HTMLDivElement;
  private readonly onlineEl: HTMLDivElement;
  private readonly rematchBtn: HTMLDivElement;
  private readonly lobbyBtn: HTMLDivElement;
  private readonly statusEl: HTMLDivElement;
  private lastLive = '';
  private provisional = false;

  constructor(ui: HTMLElement, h: MpResultHandlers) {
    this.root = el(ui, 'result mp-result hidden');
    this.head = el(this.root, 'mp-res-head');
    this.table = el(this.root, 'mp-res-table', '', 'table');
    this.noteEl = el(this.root, 'mp-res-note hidden');
    this.onlineEl = el(this.root, 'result-online hidden');
    const bar = el(this.root, 'result-actions');
    this.rematchBtn = actionButton(bar, '', () => h.rematch(), 'result-btn mp-res-rematch');
    this.lobbyBtn = actionButton(bar, 'ロビーへ <small>[L]</small>', () => h.lobby());
    actionButton(bar, '退出 <small>[Esc]</small>', () => h.leave());
    this.statusEl = el(this.root, 'mp-res-status');
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  get open(): boolean {
    return !this.root.classList.contains('hidden');
  }

  show(v: MpResultView): void {
    this.provisional = v.provisional;
    this.head.innerHTML =
      `<span class="mp-res-title">RACE RESULT</span><span class="mp-res-course">${esc(v.courseName)}</span>${modeBadge(v.mode)}` +
      `<span class="mp-res-room mono">ROOM ${v.code}</span>`;
    this.table.innerHTML = resultRowsHtml(v.rows, v.newRecord);
    this.noteEl.classList.toggle('hidden', !v.provisional);
    this.noteEl.textContent = v.provisional ? '通信が切断されました（結果は暫定）' : '';
    this.setOnline(null);
    this.lastLive = '';
    this.root.classList.remove('hidden');
  }

  live(l: MpResultLive): void {
    const key = JSON.stringify(l) + this.provisional;
    if (key === this.lastLive) return;
    this.lastLive = key;
    if (this.provisional) {
      this.rematchBtn.classList.add('hidden');
      this.lobbyBtn.classList.add('hidden');
      this.statusEl.textContent = l.status ?? '[Esc] でタイトルへ戻ります';
      return;
    }
    this.rematchBtn.classList.remove('hidden');
    const label = l.myReady ? '✓ 再戦' : '再戦';
    this.rematchBtn.innerHTML = `${label} <small>[Enter]</small><small class="keep">（${l.ready}/${l.total} 準備OK）</small>`;
    this.rematchBtn.classList.toggle('on', l.myReady);
    this.lobbyBtn.classList.toggle('hidden', !l.isHost);
    const auto = l.autoLeft !== null ? `${Math.ceil(l.autoLeft)} 秒後に再戦が始まります` : null;
    this.statusEl.textContent = l.status ?? auto ?? (l.isHost ? '全員が準備OKなら Enter ですぐ再戦' : 'ホストがロビーへ戻すこともできます');
  }

  /** The ONLINE ranking line (SPEC 15.7), null hides it. */
  setOnline(html: string | null, cls = ''): void {
    this.onlineEl.className = `result-online ${cls}`;
    this.onlineEl.classList.toggle('hidden', html === null);
    this.onlineEl.innerHTML = html === null ? '' : `<span class="result-online-tag">ONLINE</span> ${html}`;
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
