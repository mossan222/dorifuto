// Photo mode UI (docs/SPEC_REPLAY_AND_PHOTO.md 3.3): [✕ 戻る] · weather [☀][🌧][🌫] · [透かし ON] · [👁 UI] on
// top, the FOV slider and the 56 px shutter on the right (right thumb), [↺] and the gesture hint at the
// bottom; the whole screen under them is the orbit gesture layer (drag: rotate, wheel / pinch: distance,
// right drag / two-finger slide: look height). After a shot the preview sheet offers 保存 / 共有 / 閉じる.
import type { Weather } from '../config/weather';
import { PHOTO } from '../config/photo';
import { el } from './dom';

export interface PhotoUiActions {
  exit(): void;
  shutter(): void;
  weather(w: Weather): void;
  watermark(): void;
  rotate(dxPx: number, dyPx: number): void;
  zoom(wheel: number): void;
  pinch(scale: number): void;
  lift(m: number): void;
  setFov(deg: number): void;
  fovBy(deg: number): void;
  reset(): void;
  save(): void;
  share(): void;
}

const WEATHER_ICON: Record<Weather, string> = { clear: '☀', rain: '🌧', fog: '🌫' };

export class PhotoUi {
  private root: HTMLDivElement;
  private wTabs = new Map<Weather, HTMLDivElement>();
  private wmBtn: HTMLDivElement;
  private fovTrack: HTMLDivElement;
  private fovKnob: HTMLDivElement;
  private hint: HTMLDivElement;
  private flashEl: HTMLDivElement;
  private sheet: HTMLDivElement;
  private img: HTMLImageElement;
  private shareBtn: HTMLDivElement;
  private sheetNote: HTMLDivElement;
  private hintLeft = 0;
  private uiHidden = false;
  private readonly pts = new Map<number, { x: number; y: number; button: number }>();
  private pinchD = 0;
  private pinchY = 0;
  private fovFrac = 0.5;

  constructor(
    ui: HTMLElement,
    actions: PhotoUiActions,
  ) {
    this.root = el(ui, 'photo hidden');
    const layer = el(this.root, 'photo-layer');
    const top = el(this.root, 'photo-top photo-chrome');
    const btn = (parent: HTMLElement, cls: string, html: string, fn: () => void) => {
      const b = el(parent, `photo-btn ${cls}`, html);
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        fn();
      });
      return b;
    };
    btn(top, 'photo-exit', '✕ 戻る', () => actions.exit());
    el(top, 'photo-gap');
    const wt = el(top, 'photo-weather');
    for (const w of ['clear', 'rain', 'fog'] as Weather[]) this.wTabs.set(w, btn(wt, 'photo-w', WEATHER_ICON[w], () => actions.weather(w)));
    this.wmBtn = btn(top, 'photo-wm', '透かし ON', () => actions.watermark());
    btn(top, 'photo-eye', '👁 UI', () => this.setUiHidden(true));

    const side = el(this.root, 'photo-side photo-chrome');
    this.fovTrack = el(side, 'photo-fov');
    el(this.fovTrack, 'photo-fov-label', 'FOV');
    this.fovKnob = el(this.fovTrack, 'photo-fov-knob');
    const shutter = btn(side, 'photo-shutter', '', () => actions.shutter());
    shutter.title = 'シャッター [Enter]';
    const bottom = el(this.root, 'photo-bottom photo-chrome');
    btn(bottom, 'photo-reset', '↺', () => actions.reset());
    this.hint = el(bottom, 'photo-hint', 'ドラッグ: 回転 / ピンチ・ホイール: 距離 / 2 本指上下・右ドラッグ: 高さ　UI は画像に写りません');
    this.flashEl = el(this.root, 'photo-flash hidden');

    // FOV slider (vertical, top = wide)
    const fovAt = (e: PointerEvent) => {
      const r = this.fovTrack.getBoundingClientRect();
      const f = r.height > 0 ? Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) : 0.5;
      this.setFovFrac(f);
      const [lo, hi] = PHOTO.ORBIT.FOV;
      actions.setFov(hi - (hi - lo) * f);
    };
    this.fovTrack.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        this.fovTrack.setPointerCapture(e.pointerId);
      } catch {
        // synthetic pointer
      }
      fovAt(e);
    });
    this.fovTrack.addEventListener('pointermove', (e) => {
      if (e.buttons || e.pointerType === 'touch') fovAt(e);
    });

    // orbit gestures
    layer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.uiHidden) this.setUiHidden(false);
      try {
        layer.setPointerCapture(e.pointerId);
      } catch {
        // synthetic pointer
      }
      this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
      this.startPinch();
    });
    layer.addEventListener('pointermove', (e) => {
      const p = this.pts.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.pts.size >= 2) {
        const [a, b] = [...this.pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const my = (a.y + b.y) / 2;
        if (this.pinchD > 0 && d > 0) actions.pinch(d / this.pinchD);
        actions.lift(-(my - this.pinchY) * PHOTO.ORBIT.LIFT_PER_PX);
        this.pinchD = d;
        this.pinchY = my;
        return;
      }
      if (p.button === 2) actions.lift(-dy * PHOTO.ORBIT.LIFT_PER_PX);
      else actions.rotate(dx, dy);
    });
    const up = (e: PointerEvent) => {
      this.pts.delete(e.pointerId);
      this.startPinch();
    };
    layer.addEventListener('pointerup', up);
    layer.addEventListener('pointercancel', up);
    layer.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (e.shiftKey) actions.fovBy(e.deltaY * PHOTO.ORBIT.FOV_WHEEL);
        else actions.zoom(e.deltaY);
      },
      { passive: false },
    );
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    this.root.addEventListener('mousemove', () => {
      if (this.uiHidden && this.pts.size === 0) this.setUiHidden(false);
    });

    // preview sheet
    this.sheet = el(this.root, 'photo-sheet hidden');
    const box = el(this.sheet, 'photo-sheet-box');
    this.img = el(box, 'photo-sheet-img', '', 'img');
    this.img.alt = 'photo';
    this.sheetNote = el(box, 'photo-sheet-note hidden');
    const row = el(box, 'photo-sheet-row');
    btn(row, 'photo-save', '保存', () => actions.save());
    this.shareBtn = btn(row, 'photo-share', '共有…', () => actions.share());
    btn(row, 'photo-close', '閉じる', () => this.closeSheet());
    this.sheet.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  private startPinch(): void {
    if (this.pts.size >= 2) {
      const [a, b] = [...this.pts.values()];
      this.pinchD = Math.hypot(a.x - b.x, a.y - b.y);
      this.pinchY = (a.y + b.y) / 2;
    } else this.pinchD = 0;
  }

  get open(): boolean {
    return !this.root.classList.contains('hidden');
  }

  get sheetOpen(): boolean {
    return !this.sheet.classList.contains('hidden');
  }

  show(weather: Weather, watermark: boolean, fov: number): void {
    this.root.classList.remove('hidden');
    this.setWeather(weather);
    this.setWatermark(watermark);
    this.syncFov(fov);
    this.setUiHidden(false);
    this.closeSheet();
    this.hintLeft = PHOTO.HINT_TIME;
    this.hint.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
    this.pts.clear();
    this.closeSheet();
  }

  setWeather(w: Weather): void {
    for (const [k, b] of this.wTabs) b.classList.toggle('sel', k === w);
  }

  setWatermark(on: boolean): void {
    this.wmBtn.textContent = on ? '透かし ON' : '透かし OFF';
    this.wmBtn.classList.toggle('sel', on);
  }

  private setFovFrac(f: number): void {
    this.fovFrac = f;
    this.fovKnob.style.top = `${(f * 100).toFixed(1)}%`;
  }

  /** Knob position from the shown FOV. */
  syncFov(fov: number): void {
    const [lo, hi] = PHOTO.ORBIT.FOV;
    const f = (hi - fov) / (hi - lo);
    if (Math.abs(f - this.fovFrac) > 0.002) this.setFovFrac(Math.min(1, Math.max(0, f)));
  }

  /** Hide every control (H / 👁); a tap or mouse move brings them back. */
  setUiHidden(on: boolean): void {
    this.uiHidden = on;
    this.root.classList.toggle('ui-off', on);
  }

  toggleUi(): void {
    this.setUiHidden(!this.uiHidden);
  }

  flash(): void {
    const f = this.flashEl;
    f.classList.remove('hidden');
    f.style.animationDuration = `${PHOTO.FLASH_TIME}s`;
    f.classList.remove('on');
    void f.offsetWidth;
    f.classList.add('on');
    setTimeout(() => f.classList.add('hidden'), PHOTO.FLASH_TIME * 1000 + 50);
  }

  /** Preview of the shot (object URL); `canShare`: the device share sheet takes the file. */
  showSheet(url: string, canShare: boolean, note: string | null = null): void {
    this.img.src = url;
    this.shareBtn.classList.toggle('hidden', !canShare);
    this.setSheetNote(note);
    this.sheet.classList.remove('hidden');
  }

  setSheetNote(note: string | null): void {
    this.sheetNote.classList.toggle('hidden', note === null);
    this.sheetNote.textContent = note ?? '';
  }

  closeSheet(): void {
    this.sheet.classList.add('hidden');
    this.img.removeAttribute('src');
  }

  tick(realDt: number): void {
    if (this.hintLeft > 0) {
      this.hintLeft -= realDt;
      if (this.hintLeft <= 0) this.hint.classList.add('hidden');
    }
  }
}
