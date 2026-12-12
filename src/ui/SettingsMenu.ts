// Settings (SPEC 5.6, TASKS 4-9): volume, camera shake, FOV effects, speed lines, ghost. Modal over the
// title / course select / pause menu. Keys: ↑ ↓ row, ← → change, Enter toggle, Esc / O close; every row
// is also tappable. Each change is saved and applied at once through onChange.
import type { Input } from '../core/Input';
import type { Settings } from '../save/SaveStore';
import { actionButton, el } from './dom';

type Row =
  | { key: 'volume' | 'shake'; label: string; kind: 'level'; step: number }
  | { key: 'fovFx' | 'speedLines' | 'showGhost'; label: string; kind: 'toggle' };

const ROWS: Row[] = [
  { key: 'volume', label: '音量', kind: 'level', step: 0.1 },
  { key: 'shake', label: 'カメラシェイク', kind: 'level', step: 0.25 },
  { key: 'fovFx', label: 'FOV 演出（速度・ブースト）', kind: 'toggle' },
  { key: 'speedLines', label: 'スピードライン', kind: 'toggle' },
  { key: 'showGhost', label: 'ゴースト表示', kind: 'toggle' },
];

export type SettingsPatch = Partial<Pick<Settings, 'volume' | 'shake' | 'fovFx' | 'speedLines' | 'showGhost'>>;

/** Next value of a 0..1 level stepped by ±step (rounded to the step grid). */
export function stepLevel(v: number, step: number, dir: -1 | 1): number {
  const n = Math.round(v / step) + dir;
  return Math.min(1, Math.max(0, Math.round(n * step * 1000) / 1000));
}

export class SettingsMenu {
  private root: HTMLDivElement;
  private rowEls: HTMLDivElement[] = [];
  private valueEls: HTMLSpanElement[] = [];
  private cur = 0;
  private values!: Settings;
  open = false;

  constructor(
    ui: HTMLElement,
    private onChange: (patch: SettingsPatch) => void,
  ) {
    this.root = el(ui, 'menu-screen settings hidden');
    const box = el(this.root, 'menu-box');
    el(box, 'menu-title', 'SETTINGS');
    const list = el(box, 'settings-list');
    ROWS.forEach((r, i) => {
      const row = el(list, 'settings-row');
      el(row, 'settings-label', r.label);
      const ctl = el(row, 'settings-ctl');
      if (r.kind === 'level') actionButton(ctl, '−', () => this.change(i, -1), 'settings-btn');
      const val = el(ctl, 'settings-val mono', '', 'span');
      if (r.kind === 'level') actionButton(ctl, '+', () => this.change(i, 1), 'settings-btn');
      else val.addEventListener('click', () => this.change(i, 1));
      row.addEventListener('pointerenter', () => this.focus(i));
      this.rowEls.push(row);
      this.valueEls.push(val);
    });
    const bar = el(box, 'result-actions');
    actionButton(bar, '閉じる <small>[Esc]</small>', () => this.close());
    el(box, 'select-help', '↑ ↓ で項目　← → で変更');
    // SPEC 14.7 / 14.8: install button (when installable) and the version
    const foot = el(box, 'settings-foot');
    this.installBtn = actionButton(foot, '', () => this.onInstall(), 'install-btn hidden');
    this.versionEl = el(foot, 'app-version mono');
  }

  private installBtn: HTMLDivElement;
  private versionEl: HTMLDivElement;
  private onInstall: () => void = () => {};

  setVersion(text: string): void {
    this.versionEl.textContent = text;
  }

  /** Install button: label, or null to hide it. */
  setInstall(label: string | null, onTap: () => void): void {
    this.onInstall = onTap;
    this.installBtn.textContent = label ?? '';
    this.installBtn.classList.toggle('hidden', label === null);
  }

  show(values: Settings): void {
    this.values = { ...values };
    this.open = true;
    this.focus(0);
    this.refresh();
    this.root.classList.remove('hidden');
  }

  close(): void {
    this.open = false;
    this.root.classList.add('hidden');
  }

  /** Keyboard while open (the caller then drops this frame's key presses). */
  handle(input: Input): void {
    if (input.wasPressed('Escape') || input.wasPressed('KeyO')) {
      this.close();
      return;
    }
    if (input.wasPressed('ArrowUp') || input.wasPressed('KeyW')) this.focus(this.cur - 1);
    if (input.wasPressed('ArrowDown') || input.wasPressed('KeyS')) this.focus(this.cur + 1);
    if (input.wasPressed('ArrowLeft') || input.wasPressed('KeyA')) this.change(this.cur, -1);
    if (input.wasPressed('ArrowRight') || input.wasPressed('KeyD')) this.change(this.cur, 1);
    if (input.wasPressed('Enter') || input.wasPressed('NumpadEnter') || input.wasPressed('Space')) {
      if (ROWS[this.cur].kind === 'toggle') this.change(this.cur, 1);
      else this.close();
    }
  }

  private focus(i: number): void {
    this.cur = (i + ROWS.length) % ROWS.length;
    this.rowEls.forEach((r, k) => r.classList.toggle('sel', k === this.cur));
  }

  private change(i: number, dir: -1 | 1): void {
    const r = ROWS[i];
    this.focus(i);
    const patch: SettingsPatch = {};
    if (r.kind === 'level') patch[r.key] = stepLevel(this.values[r.key], r.step, dir);
    else patch[r.key] = !this.values[r.key];
    Object.assign(this.values, patch);
    this.refresh();
    this.onChange(patch);
  }

  private refresh(): void {
    ROWS.forEach((r, i) => {
      const v = this.values[r.key];
      this.valueEls[i].textContent =
        r.kind === 'level' ? `${Math.round((v as number) * 100)}%` : v ? 'ON' : 'OFF';
      this.valueEls[i].classList.toggle('off', v === false || v === 0);
    });
  }
}
