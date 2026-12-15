// Settings (SPEC 5.6, TASKS 4-9): volume, camera shake, FOV effects, speed lines, ghost, the online #1's
// ghost (v1.4, SPEC 15.11), camera view / start intro (v1.6, docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.10). Modal over the course select / pause menu. Keys: ↑ ↓ row, ← → change, Enter
// toggle, Esc / O close; a toggle row toggles when tapped anywhere on it, a level row with − / +. Each change
// is saved and applied at once through onChange (Game.applySettings → core/settingsApply.ts).
import type { Input } from '../core/Input';
import { CAMERA_VIEWS, type Settings } from '../save/SaveStore';
import { actionButton, el } from './dom';

type Row =
  | { key: 'volume' | 'shake'; label: string; kind: 'level'; step: number }
  | { key: 'fovFx' | 'speedLines' | 'showGhost' | 'topGhost' | 'introCam'; label: string; kind: 'toggle' }
  | { key: 'cameraView'; label: string; kind: 'choice' };

/** Labels of the camera view choice row. */
export const CAMERA_VIEW_LABEL: Record<Settings['cameraView'], string> = { chase: '3人称', cockpit: '1人称' };

const ROWS: Row[] = [
  { key: 'volume', label: '音量', kind: 'level', step: 0.1 },
  { key: 'cameraView', label: 'カメラ視点 [V]', kind: 'choice' },
  { key: 'introCam', label: 'スタート演出', kind: 'toggle' },
  { key: 'shake', label: 'カメラシェイク', kind: 'level', step: 0.25 },
  { key: 'fovFx', label: 'FOV 演出（速度・ブースト）', kind: 'toggle' },
  { key: 'speedLines', label: 'スピードライン', kind: 'toggle' },
  { key: 'showGhost', label: 'ゴースト表示', kind: 'toggle' },
  { key: 'topGhost', label: 'ランキング1位ゴースト', kind: 'toggle' },
];

export type SettingsPatch = Partial<Pick<Settings, 'volume' | 'shake' | 'fovFx' | 'speedLines' | 'showGhost' | 'topGhost' | 'cameraView' | 'introCam'>>;

/** Next value of the camera view choice (wraps both ways). */
export function nextCameraView(v: Settings['cameraView'], dir: -1 | 1): Settings['cameraView'] {
  const i = CAMERA_VIEWS.indexOf(v);
  return CAMERA_VIEWS[(i + dir + CAMERA_VIEWS.length) % CAMERA_VIEWS.length];
}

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
      else {
        // the whole row is the switch (the ON / OFF text alone was a small target)
        row.classList.add('settings-toggle');
        row.setAttribute('role', 'switch');
        row.addEventListener('click', (e) => {
          e.preventDefault();
          this.change(i, 1);
        });
      }
      row.addEventListener('pointerenter', () => this.focus(i));
      this.rowEls.push(row);
      this.valueEls.push(val);
    });
    const bar = el(box, 'result-actions');
    actionButton(bar, '閉じる <small>[Esc]</small>', () => this.close());
    el(box, 'select-help', '↑ ↓ で項目　← → で変更');
    // SPEC 14.7 / 14.8: install button (when installable) and the version
    const foot = el(box, 'settings-foot');
    // SPEC 15.4: player name (online on only)
    this.nameRow = el(foot, 'settings-name hidden');
    this.nameEl = el(this.nameRow, 'settings-name-val', '', 'span');
    actionButton(this.nameRow, '変更 <small>[N]</small>', () => this.onName(), 'settings-btn settings-name-btn');
    el(this.nameRow, 'settings-name-note', '端末のデータを消すと別のプレイヤー扱いになり、記録は引き継がれません');
    this.fsSlot = el(foot, 'fs-slot');
    this.installBtn = actionButton(foot, '', () => this.onInstall(), 'install-btn hidden');
    this.versionEl = el(foot, 'app-version mono');
  }

  private installBtn: HTMLDivElement;
  /** Fullscreen toggle slot (ui/FullscreenUi.ts), above the install button. */
  readonly fsSlot: HTMLDivElement;
  private nameRow: HTMLDivElement;
  private nameEl: HTMLSpanElement;
  private onName: () => void = () => {};
  private versionEl: HTMLDivElement;
  private onInstall: () => void = () => {};

  /** Player name row: the name (null = not registered), or hide the row (onChange null = online off). */
  setPlayerName(name: string | null, onChange: (() => void) | null): void {
    this.nameRow.classList.toggle('hidden', onChange === null);
    if (onChange) this.onName = onChange;
    this.nameEl.textContent = `プレイヤー名: ${name ?? '未登録'}`;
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
    if (input.wasPressed('KeyN') && !this.nameRow.classList.contains('hidden')) {
      this.onName();
      return;
    }
    if (input.wasPressed('ArrowUp') || input.wasPressed('KeyW')) this.focus(this.cur - 1);
    if (input.wasPressed('ArrowDown') || input.wasPressed('KeyS')) this.focus(this.cur + 1);
    if (input.wasPressed('ArrowLeft') || input.wasPressed('KeyA')) this.change(this.cur, -1);
    if (input.wasPressed('ArrowRight') || input.wasPressed('KeyD')) this.change(this.cur, 1);
    if (input.wasPressed('Enter') || input.wasPressed('NumpadEnter') || input.wasPressed('Space')) {
      if (ROWS[this.cur].kind !== 'level') this.change(this.cur, 1);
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
    else if (r.kind === 'choice') patch[r.key] = nextCameraView(this.values[r.key], dir);
    else patch[r.key] = !this.values[r.key];
    Object.assign(this.values, patch);
    this.refresh();
    this.onChange(patch);
  }

  private refresh(): void {
    ROWS.forEach((r, i) => {
      const v = this.values[r.key];
      this.valueEls[i].textContent =
        r.kind === 'level' ? `${Math.round((v as number) * 100)}%` : r.kind === 'choice' ? CAMERA_VIEW_LABEL[v as Settings['cameraView']] : v ? 'ON' : 'OFF';
      this.valueEls[i].classList.toggle('off', v === false || v === 0);
      if (r.kind === 'toggle') this.rowEls[i].setAttribute('aria-checked', v ? 'true' : 'false');
    });
  }
}
