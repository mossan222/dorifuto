// Player name dialog (SPEC 15.4): a native <input> (soft keyboard on touch), the public-name note, and
// 登録 / スキップ (or キャンセル when changing). Keys typed into the input never reach the game.
import { NAME } from '../config/online';
import { actionButton, el } from './dom';

export interface NameDialogHandlers {
  /** Validate and save; resolves an error text to show, or null when done. */
  submit(raw: string): Promise<string | null>;
  /** Closed without a name (skip / cancel). */
  dismiss(): void;
}

export class NameDialog {
  private root: HTMLDivElement;
  private titleEl: HTMLDivElement;
  private input: HTMLInputElement;
  private errEl: HTMLDivElement;
  private okBtn: HTMLDivElement;
  private noBtn: HTMLDivElement;
  private busy = false;
  private h: NameDialogHandlers | null = null;

  constructor(ui: HTMLElement) {
    this.root = el(ui, 'menu-screen name-dialog hidden');
    const box = el(this.root, 'menu-box name-box');
    this.titleEl = el(box, 'menu-title', 'PLAYER NAME');
    el(box, 'name-note', '名前はランキングとオンライン対戦で公開されます');
    this.input = el(box, 'name-input', '', 'input');
    this.input.type = 'text';
    this.input.maxLength = NAME.NAME_MAX * 2; // UTF-16 units; the real limit (code points) is checked on submit
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;
    this.input.enterKeyHint = 'done';
    this.errEl = el(box, 'name-error');
    const bar = el(box, 'result-actions');
    this.okBtn = actionButton(bar, '登録 <small>[Enter]</small>', () => void this.submit());
    this.noBtn = actionButton(bar, 'スキップ <small>[Esc]</small>', () => this.dismiss());
    el(box, 'name-help', `1〜${NAME.NAME_MAX} 文字。端末のデータを消すと別のプレイヤーとして扱われます`);
    // the game listens on window: key presses in the input stop here (keyups pass, so no key stays "held")
    const stop = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        void this.submit();
      } else if (e.code === 'Escape') {
        e.preventDefault();
        this.dismiss();
      }
    };
    this.input.addEventListener('keydown', stop);
    this.root.addEventListener('click', (e) => e.stopPropagation());
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  get open(): boolean {
    return !this.root.classList.contains('hidden');
  }

  show(initial: string, handlers: NameDialogHandlers, change = false): void {
    this.h = handlers;
    this.busy = false;
    this.titleEl.textContent = change ? 'CHANGE NAME' : 'PLAYER NAME';
    this.noBtn.innerHTML = `${change ? 'キャンセル' : 'スキップ'} <small>[Esc]</small>`;
    this.input.value = initial;
    this.errEl.textContent = '';
    this.root.classList.remove('hidden');
    // desktop: type at once (touch: the tap on the field opens the soft keyboard)
    setTimeout(() => {
      if (!this.open) return;
      this.input.focus();
      this.input.select();
    }, 0);
  }

  /** Keys reach the game only when the input has no focus: Enter / Esc still work. */
  handle(input: { wasPressed(code: string): boolean }): void {
    if (input.wasPressed('Escape')) this.dismiss();
    else if (input.wasPressed('Enter') || input.wasPressed('NumpadEnter')) void this.submit();
  }

  private async submit(): Promise<void> {
    if (this.busy || !this.h) return;
    this.busy = true;
    this.okBtn.classList.add('busy');
    let err: string | null = null;
    try {
      err = await this.h.submit(this.input.value);
    } catch {
      err = '保存できませんでした';
    }
    this.busy = false;
    this.okBtn.classList.remove('busy');
    if (err) {
      this.errEl.textContent = err;
      this.input.focus();
      return;
    }
    this.close();
  }

  private dismiss(): void {
    if (this.busy) return;
    const h = this.h;
    this.close();
    h?.dismiss();
  }

  close(): void {
    this.input.blur();
    this.root.classList.add('hidden');
    this.h = null;
  }
}
