// ?debug=1 room race panel (SPEC 16.13 / 16.15): the live public index /v1/lobbies (code, players, course,
// age of the last refresh) and the room / connection state; with ?online=mock the buttons「ボットを切断」
// (the bot host of the current room drops: index removal and host takeover) and「自分の回線」(the own mock
// connection off / on: onDisconnect, reconnect, the 15 s provisional result).
import { actionButton, el } from './dom';
import { esc } from './MpHud';

export interface MpDebugHandlers {
  dropBot?(): void;
  toggleNet?(): void;
}

export interface MpDebugIndexRow {
  code: string;
  count: number;
  course: string;
  mode: string;
  ageS: number;
}

export class MpDebugPanel {
  private readonly root: HTMLDivElement;
  private readonly infoEl: HTMLDivElement;
  private readonly indexEl: HTMLDivElement;
  private last = '';

  constructor(ui: HTMLElement, h: MpDebugHandlers) {
    this.root = el(ui, 'mp-debug mono');
    el(this.root, 'mp-debug-title', 'MP DEBUG');
    this.infoEl = el(this.root, 'mp-debug-info');
    el(this.root, 'mp-debug-title', '/v1/lobbies');
    this.indexEl = el(this.root, 'mp-debug-index');
    const bar = el(this.root, 'mp-debug-bar');
    if (h.dropBot) actionButton(bar, 'ボットを切断', () => h.dropBot!(), 'mp-debug-btn');
    if (h.toggleNet) actionButton(bar, '自分の回線 切断/復帰', () => h.toggleNet!(), 'mp-debug-btn');
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  /** Hidden during a race (the HUD debug text is there); the next render shows it again. */
  hide(): void {
    this.root.classList.add('hidden');
  }

  render(info: string, index: readonly MpDebugIndexRow[]): void {
    this.root.classList.remove('hidden');
    const html = index.length
      ? index.map((r) => `${esc(r.code)}  ${r.count}/4  ${esc(r.course)} ${esc(r.mode)}  ${r.ageS}s`).join('<br>')
      : '（なし）';
    const key = info + html;
    if (key === this.last) return;
    this.last = key;
    this.infoEl.textContent = info;
    this.indexEl.innerHTML = html;
  }
}
