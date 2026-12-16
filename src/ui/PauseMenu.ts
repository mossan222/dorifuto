// Pause menu (SPEC 1.2 PAUSED): resume [Esc], retry [R], view switch [V] (v1.6), photo mode [X] (v1.8), settings [O], fullscreen [F], title [Q]. Buttons go through
// Input as virtual key presses so the state handles taps and keys the same way.
import { actionButton, el } from './dom';

export class PauseMenu {
  private root: HTMLDivElement;
  /** Fullscreen toggle slot (ui/FullscreenUi.ts), under the settings button. */
  readonly fsSlot: HTMLDivElement;

  constructor(ui: HTMLElement, press: (code: string) => void) {
    this.root = el(ui, 'menu-screen hidden');
    const box = el(this.root, 'menu-box');
    el(box, 'menu-title', 'PAUSE');
    const list = el(box, 'menu-list');
    actionButton(list, '▶ 再開 <small>[Esc]</small>', () => press('Escape'));
    actionButton(list, '↺ リトライ <small>[R]</small>', () => press('KeyR'));
    actionButton(list, '👁 視点切替 <small>[V]</small>', () => press('KeyV'));
    actionButton(list, '📷 フォトモード <small>[X]</small>', () => press('KeyX'));
    actionButton(list, '⚙ 設定 <small>[O]</small>', () => press('KeyO'));
    this.fsSlot = el(list, 'fs-slot');
    actionButton(list, '⌂ タイトルへ <small>[Q]</small>', () => press('KeyQ'));
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
