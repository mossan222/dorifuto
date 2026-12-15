// Settings (SPEC 5.6, TASKS 4-9): volume, camera shake, FOV effects, speed lines, ghost, the online #1's
// ghost (v1.4, SPEC 15.11), camera view / start intro (v1.6, docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.10), weather / rear
// view (v1.7, docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.6: the weather row is locked during a run). Modal over the course select / pause menu. Keys: ↑ ↓ row, ← → change, Enter
// toggle, Esc / O close; a toggle row toggles when tapped anywhere on it, a level row with − / +. Each change
// is saved and applied at once through onChange (Game.applySettings → core/settingsApply.ts).
import type { Input } from '../core/Input';
import { REAR_VIEW_LABEL, REAR_VIEWS } from '../config/rearView';
import { WEATHER_LABEL, WEATHERS } from '../config/weather';
import { CAMERA_VIEWS, type Settings } from '../save/SaveStore';
import { actionButton, el } from './dom';

type Row =
  | { key: 'volume' | 'shake'; label: string; kind: 'level'; step: number }
  | { key: 'fovFx' | 'speedLines' | 'showGhost' | 'topGhost' | 'introCam'; label: string; kind: 'toggle' }
  | { key: ChoiceKey; label: string; kind: 'choice' };

type ChoiceKey = 'cameraView' | 'weather' | 'rearView';

/** Labels of the camera view choice row. */
export const CAMERA_VIEW_LABEL: Record<Settings['cameraView'], string> = { chase: '3人称', cockpit: '1人称' };

/** Values and labels of every choice row. */
const CHOICES: { [K in ChoiceKey]: { list: readonly Settings[K][]; label: Record<Settings[K], string> } } = {
  cameraView: { list: CAMERA_VIEWS, label: CAMERA_VIEW_LABEL },
  weather: { list: WEATHERS, label: WEATHER_LABEL },
  rearView: { list: REAR_VIEWS, label: REAR_VIEW_LABEL },
};

/** Shown on the weather row while it is locked (during a run). */
export const WEATHER_LOCKED_NOTE = 'コース選択で変更できます';

const ROWS: Row[] = [
  { key: 'volume', label: '音量', kind: 'level', step: 0.1 },
  { key: 'cameraView', label: 'カメラ視点 [V]', kind: 'choice' },
  { key: 'rearView', label: '後方表示（1人称）', kind: 'choice' },
  { key: 'weather', label: '天候', kind: 'choice' },
  { key: 'introCam', label: 'スタート演出', kind: 'toggle' },
  { key: 'shake', label: 'カメラシェイク', kind: 'level', step: 0.25 },
  { key: 'fovFx', label: 'FOV 演出（速度・ブースト）', kind: 'toggle' },
  { key: 'speedLines', label: 'スピードライン', kind: 'toggle' },
  { key: 'showGhost', label: 'ゴースト表示', kind: 'toggle' },
  { key: 'topGhost', label: 'ランキング1位ゴースト', kind: 'toggle' },
];

export type SettingsPatch = Partial<Pick<Settings, 'volume' | 'shake' | 'fovFx' | 'speedLines' | 'showGhost' | 'topGhost' | 'cameraView' | 'introCam' | 'weather' | 'rearView'>>;

/** Next value of a choice (wraps both ways; an unknown value → the first). */
export function nextChoice<T>(list: readonly T[], v: T, dir: -1 | 1): T {
  const i = list.indexOf(v);
  if (i < 0) return list[0];
  return list[(i + dir + list.length) % list.length];
}

/** Next value of the camera view choice (wraps both ways). */
export function nextCameraView(v: Settings['cameraView'], dir: -1 | 1): Settings['cameraView'] {
  return nextChoice(CAMERA_VIEWS, v, dir);
}

/**
 * The patch a change of row `key` by `dir` makes, or null when nothing changes (the weather row while locked).
 * Pure: tested in tests/menus.test.ts.
 */
export function settingsChange(values: Settings, key: Row['key'], dir: -1 | 1, weatherLocked = false): SettingsPatch | null {
  const r = ROWS.find((x) => x.key === key);
  if (!r) return null;
  if (r.kind === 'level') return { [r.key]: stepLevel(values[r.key], r.step, dir) };
  if (r.kind === 'toggle') return { [r.key]: !values[r.key] };
  if (r.key === 'weather' && weatherLocked) return null;
  const c = CHOICES[r.key] as { list: readonly unknown[] };
  return { [r.key]: nextChoice(c.list, values[r.key], dir) } as SettingsPatch;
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
  private weatherLocked = false;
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

  /** weatherLocked: during a run the weather row is greyed out (change it on the course select). */
  show(values: Settings, weatherLocked = false): void {
    this.values = { ...values };
    this.weatherLocked = weatherLocked;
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
    const patch = settingsChange(this.values, r.key, dir, this.weatherLocked);
    if (!patch) return;
    Object.assign(this.values, patch);
    this.refresh();
    this.onChange(patch);
  }

  private refresh(): void {
    ROWS.forEach((r, i) => {
      const v = this.values[r.key];
      const locked = r.key === 'weather' && this.weatherLocked;
      this.valueEls[i].textContent =
        r.kind === 'level'
          ? `${Math.round((v as number) * 100)}%`
          : r.kind === 'choice'
            ? (CHOICES[r.key].label as Record<string, string>)[v as string] + (locked ? `（${WEATHER_LOCKED_NOTE}）` : '')
            : v
              ? 'ON'
              : 'OFF';
      this.rowEls[i].classList.toggle('locked', locked);
      this.valueEls[i].classList.toggle('off', v === false || v === 0);
      if (r.kind === 'toggle') this.rowEls[i].setAttribute('aria-checked', v ? 'true' : 'false');
    });
  }
}
