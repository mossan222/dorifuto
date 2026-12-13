// ONLINE_MENU (SPEC 16.2): クイックマッチ (16.15: 対戦相手を探しています… with a cancel) / 部屋を作る (公開 ⇄ 非公開,
// default 非公開) / コードで参加 (4 digits: number keys, or the on-screen keypad) / 戻る, the player name
// and a status line (connecting, errors such as ルームが見つかりません). Buttons go through the handlers;
// the state maps the keys to the same handlers.
import { actionButton, el } from './dom';

export type OnlineMenuItem = 'quick' | 'create' | 'join' | 'back';
export const ONLINE_MENU_ITEMS: readonly OnlineMenuItem[] = ['quick', 'create', 'join', 'back'];

export interface OnlineMenuHandlers {
  pick(item: OnlineMenuItem): void;
  toggleVisibility(): void;
  digit(d: string): void;
  backspace(): void;
  changeName(): void;
  /** Cancel the quick match search. */
  cancel(): void;
}

export interface OnlineMenuView {
  selected: OnlineMenuItem;
  visibility: 'public' | 'private';
  code: string;
  name: string | null;
  status: string | null;
  error: boolean;
  busy: boolean;
  quickEnabled: boolean;
  /** A quick match search is running (the cancel button shows). */
  searching: boolean;
}

export class OnlineMenu {
  private readonly root: HTMLDivElement;
  private readonly items = new Map<OnlineMenuItem, HTMLDivElement>();
  private readonly visEl: HTMLDivElement;
  private readonly codeCells: HTMLDivElement[] = [];
  private readonly nameEl: HTMLDivElement;
  private readonly nameBtn: HTMLDivElement;
  private readonly statusEl: HTMLDivElement;
  private readonly cancelBtn: HTMLDivElement;

  constructor(ui: HTMLElement, h: OnlineMenuHandlers) {
    this.root = el(ui, 'menu-screen om-screen hidden');
    const box = el(this.root, 'menu-box om-box');
    el(box, 'menu-title', 'ONLINE');
    const nameRow = el(box, 'om-name');
    this.nameEl = el(nameRow, 'om-name-text');
    this.nameBtn = actionButton(nameRow, '変更', () => h.changeName(), 'result-btn om-name-btn');
    const list = el(box, 'menu-list om-list');
    this.items.set('quick', actionButton(list, '⚡ クイックマッチ <small class="keep">公開ルームに自動で参加</small>', () => h.pick('quick'), 'result-btn om-item om-quick'));
    const create = actionButton(list, '', () => h.pick('create'), 'result-btn om-item om-create');
    el(create, 'om-label', '＋ 部屋を作る');
    this.visEl = el(create, 'om-vis');
    this.visEl.addEventListener('click', (e) => {
      e.stopPropagation();
      h.toggleVisibility();
    });
    this.items.set('create', create);
    const join = actionButton(list, '', () => h.pick('join'), 'result-btn om-item om-join');
    el(join, 'om-label', '# コードで参加');
    const cells = el(join, 'om-code mono');
    for (let i = 0; i < 4; i++) this.codeCells.push(el(cells, 'om-code-cell'));
    this.items.set('join', join);
    const pad = el(list, 'om-pad');
    for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '参加']) {
      const b = actionButton(pad, k, () => (k === '⌫' ? h.backspace() : k === '参加' ? h.pick('join') : h.digit(k)), 'result-btn om-key');
      if (k === '参加') b.classList.add('om-key-go');
    }
    this.items.set('back', actionButton(list, '← 戻る <small>[Esc]</small>', () => h.pick('back'), 'result-btn om-item'));
    this.statusEl = el(box, 'om-status');
    this.cancelBtn = actionButton(box, 'キャンセル <small>[Esc]</small>', () => h.cancel(), 'result-btn om-cancel hidden');
    el(box, 'om-help', '↑↓ 選択　Enter 決定　←→ 公開／非公開　数字 コード入力');
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  get open(): boolean {
    return !this.root.classList.contains('hidden');
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  render(v: OnlineMenuView): void {
    for (const [k, e] of this.items) e.classList.toggle('selected', k === v.selected);
    this.items.get('quick')!.classList.toggle('disabled', !v.quickEnabled);
    this.visEl.textContent = v.visibility === 'public' ? '◀ 公開 ▶' : '◀ 非公開 ▶';
    this.visEl.classList.toggle('is-public', v.visibility === 'public');
    this.codeCells.forEach((c, i) => {
      c.textContent = v.code[i] ?? '';
      c.classList.toggle('cur', i === v.code.length && v.selected === 'join');
    });
    this.nameEl.textContent = v.name ? `プレイヤー: ${v.name}` : '名前が未登録です（対戦には名前が必要です）';
    this.nameBtn.textContent = v.name ? '変更' : '✎ 名前を登録';
    this.statusEl.textContent = v.status ?? '';
    this.statusEl.classList.toggle('error', v.error);
    this.root.classList.toggle('busy', v.busy);
    this.root.classList.toggle('searching', v.searching);
    this.cancelBtn.classList.toggle('hidden', !v.searching);
  }
}
