// Title screen (SPEC 9.5): logo over the autopilot demo run, PRESS ANY KEY (a tap works too).
// Bottom right (SPEC 14.7 / 14.8): the install button (when installable) and the version.
// v1.3 (SPEC 16.2): ONLINE 対戦 [N] under PRESS ANY KEY when room races are available.
import { actionButton, el } from './dom';

export class TitleScreen {
  private root: HTMLDivElement;
  private installBtn: HTMLDivElement;
  private versionEl: HTMLDivElement;
  private onlineBtn: HTMLDivElement;
  private onInstall: () => void = () => {};
  private onOnline: () => void = () => {};
  /** Fullscreen toggle slot (ui/FullscreenUi.ts), above the install button. */
  readonly fsSlot: HTMLDivElement;

  constructor(ui: HTMLElement, onTap: () => void) {
    this.root = el(ui, 'title-screen hidden');
    const box = el(this.root, 'title-box');
    el(box, 'title-logo', 'HIGHWAY<br><b>DRIFT ATTACK</b>');
    el(box, 'title-sub', '高速道路ドリフト・タイムアタック');
    el(this.root, 'title-press', 'PRESS ANY KEY');
    this.onlineBtn = actionButton(this.root, '🌐 ONLINE 対戦 <small>[N]</small>', () => this.onOnline(), 'result-btn title-online hidden');
    this.onlineBtn.addEventListener('click', (e) => e.stopPropagation());
    el(
      this.root,
      'title-help',
      'W/↑ アクセル　S/↓ ブレーキ　A D/← → ステア　Space/Shift ドリフト　R リトライ　Esc ポーズ　F 全画面',
    );
    const corner = el(this.root, 'title-corner');
    this.fsSlot = el(corner, 'fs-slot');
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

  /** ONLINE button (SPEC 16.2): its action, or null to hide it. */
  setOnline(onTap: (() => void) | null): void {
    this.onOnline = onTap ?? (() => {});
    this.onlineBtn.classList.toggle('hidden', onTap === null);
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
