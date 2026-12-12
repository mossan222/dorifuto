// Title screen (SPEC 9.5): logo over the autopilot demo run, PRESS ANY KEY (a tap works too).
// Bottom right (SPEC 14.7 / 14.8): the install button (when installable) and the version.
import { actionButton, el } from './dom';

export class TitleScreen {
  private root: HTMLDivElement;
  private installBtn: HTMLDivElement;
  private versionEl: HTMLDivElement;
  private onInstall: () => void = () => {};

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
    const corner = el(this.root, 'title-corner');
    this.installBtn = actionButton(corner, '', () => this.onInstall(), 'install-btn hidden');
    // the install button is not a "press any key" tap
    this.installBtn.addEventListener('click', (e) => e.stopPropagation());
    this.versionEl = el(corner, 'app-version mono');
    this.root.addEventListener('click', (e) => {
      e.preventDefault();
      onTap();
    });
  }

  setVersion(text: string): void {
    this.versionEl.textContent = text;
  }

  /** Install button: label, or null to hide it. */
  setInstall(label: string | null, onTap: () => void): void {
    this.onInstall = onTap;
    this.installBtn.textContent = label ?? '';
    this.installBtn.classList.toggle('hidden', label === null);
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
