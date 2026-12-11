// Title screen (SPEC 9.5): logo over the autopilot demo run, PRESS ANY KEY (a tap works too).
import { el } from './dom';

export class TitleScreen {
  private root: HTMLDivElement;

  constructor(ui: HTMLElement, onTap: () => void) {
    this.root = el(ui, 'title-screen hidden');
    const box = el(this.root, 'title-box');
    el(box, 'title-logo', 'HIGHWAY<br><b>DRIFT ATTACK</b>');
    el(box, 'title-sub', '高速道路ドリフト・タイムアタック');
    el(this.root, 'title-press', 'PRESS ANY KEY');
    el(
      this.root,
      'title-help',
      'W/↑ アクセル　S/↓ ブレーキ　A D/← → ステア　Space/Shift ドリフト　R リトライ　Esc ポーズ',
    );
    this.root.addEventListener('click', (e) => {
      e.preventDefault();
      onTap();
    });
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
