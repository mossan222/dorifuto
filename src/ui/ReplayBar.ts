// Replay controls (docs/SPEC_REPLAY_AND_PHOTO.md 2.7): top-left [✕] REPLAY badge + course + what is shown,
// the camera name toast, and the bottom bar [▶] time ━━●━━ total [1x][🎥 AUTO][HUD][📷]. The bar hides
// BAR_HIDE s after the last operation while playing; a tap on the empty screen toggles it, a double tap on
// the left / right third seeks ∓SEEK_STEP. Drag on the seek bar previews, release seeks.
import { REPLAY } from '../config/replay';
import { el } from './dom';
import { fmtTime } from './format';

export interface ReplayBarActions {
  exit(): void;
  togglePause(): void;
  /** Drag on the seek bar (fraction 0..1), release. */
  drag(frac: number): void;
  release(): void;
  seekBy(dt: number): void;
  speed(): void;
  camera(): void;
  hud(): void;
  photo(): void;
}

export interface ReplayBarView {
  time: number;
  duration: number;
  paused: boolean;
  speed: string;
  camera: string;
  hud: string;
  /** Re-simulation catching up (thin blinking bar). */
  seeking: boolean;
}

export class ReplayBar {
  private root: HTMLDivElement;
  private top: HTMLDivElement;
  private title: HTMLDivElement;
  private note: HTMLDivElement;
  private toast: HTMLDivElement;
  private bar: HTMLDivElement;
  private play: HTMLDivElement;
  private tNow: HTMLDivElement;
  private tEnd: HTMLDivElement;
  private seek: HTMLDivElement;
  private fill: HTMLDivElement;
  private knob: HTMLDivElement;
  private ticks: HTMLDivElement;
  private speedBtn: HTMLDivElement;
  private camBtn: HTMLDivElement;
  private hudBtn: HTMLDivElement;
  private idle = 0;
  private toastLeft = 0;
  private shown = true;
  /** 'none' HUD mode: everything hidden until a tap / mouse move. */
  private clean = false;
  private dragging = false;
  private lastTap = { t: -1, side: 0 };

  private readonly cache = new Map<HTMLElement, string>();

  constructor(
    ui: HTMLElement,
    actions: ReplayBarActions,
  ) {
    this.root = el(ui, 'replay hidden');
    const catcher = el(this.root, 'replay-catch');
    this.top = el(this.root, 'replay-top');
    const x = el(this.top, 'replay-btn replay-exit', '✕');
    x.title = 'リプレイ終了 [Esc]';
    const badge = el(this.top, 'replay-badge', 'REPLAY <i>●</i>');
    void badge;
    this.title = el(this.top, 'replay-title');
    this.note = el(this.top, 'replay-note hidden');
    this.toast = el(this.root, 'replay-toast hidden');
    this.bar = el(this.root, 'replay-bar');
    this.play = el(this.bar, 'replay-btn replay-play', '❚❚');
    this.tNow = el(this.bar, 'replay-time mono');
    this.seek = el(this.bar, 'replay-seek');
    const line = el(this.seek, 'replay-line');
    this.fill = el(line, 'replay-fill');
    this.ticks = el(line, 'replay-ticks');
    this.knob = el(this.seek, 'replay-knob');
    this.tEnd = el(this.bar, 'replay-time end mono');
    this.speedBtn = el(this.bar, 'replay-btn replay-speed', '1x');
    this.camBtn = el(this.bar, 'replay-btn replay-cam', '🎥 AUTO');
    this.hudBtn = el(this.bar, 'replay-btn replay-hud', 'HUD');
    const photo = el(this.bar, 'replay-btn replay-photo', '📷');
    photo.title = 'フォトモード [X]';

    const tap = (e: HTMLElement, fn: () => void) =>
      e.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.poke();
        fn();
      });
    tap(x, () => actions.exit());
    tap(this.play, () => actions.togglePause());
    tap(this.speedBtn, () => actions.speed());
    tap(this.camBtn, () => actions.camera());
    tap(this.hudBtn, () => actions.hud());
    tap(photo, () => actions.photo());

    // seek bar: drag previews, release seeks
    const frac = (ev: PointerEvent) => {
      const r = this.seek.getBoundingClientRect();
      return r.width > 0 ? Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) : 0;
    };
    this.seek.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      try {
        this.seek.setPointerCapture(ev.pointerId);
      } catch {
        // synthetic pointer
      }
      this.dragging = true;
      this.poke();
      actions.drag(frac(ev));
    });
    this.seek.addEventListener('pointermove', (ev) => {
      if (!this.dragging) return;
      this.poke();
      actions.drag(frac(ev));
    });
    const end = () => {
      if (!this.dragging) return;
      this.dragging = false;
      actions.release();
    };
    this.seek.addEventListener('pointerup', end);
    this.seek.addEventListener('pointercancel', end);
    this.seek.addEventListener('lostpointercapture', end);

    // the empty screen: tap toggles the bar, double tap on the left / right third seeks
    catcher.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      const w = window.innerWidth || 1;
      const side = ev.clientX < w / 3 ? -1 : ev.clientX > (2 * w) / 3 ? 1 : 0;
      const now = performance.now() / 1000;
      if (side !== 0 && this.lastTap.side === side && now - this.lastTap.t < REPLAY.DOUBLE_TAP) {
        this.lastTap.t = -1;
        actions.seekBy(side * REPLAY.SEEK_STEP);
        this.flashToast(side < 0 ? `◀◀ ${REPLAY.SEEK_STEP}s` : `${REPLAY.SEEK_STEP}s ▶▶`);
        return;
      }
      this.lastTap.t = now;
      this.lastTap.side = side;
      if (this.clean) {
        this.clean = false;
        this.poke();
        return;
      }
      this.shown = !this.shown;
      this.idle = 0;
      this.refreshShown();
    });
    this.root.addEventListener('mousemove', () => {
      if (this.clean) {
        this.clean = false;
        this.poke();
      } else if (!this.shown) this.poke();
    });
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get open(): boolean {
    return !this.root.classList.contains('hidden');
  }

  show(title: string, note: string | null, cpFractions: readonly number[], endMark: number | null): void {
    this.title.textContent = title;
    this.note.classList.toggle('hidden', note === null);
    this.note.textContent = note ?? '';
    this.ticks.innerHTML = cpFractions.map((f) => `<i style="left:${(f * 100).toFixed(2)}%"></i>`).join('') +
      (endMark === null ? '' : `<b style="left:${(endMark * 100).toFixed(2)}%"></b>`);
    this.root.classList.remove('hidden');
    this.clean = false;
    this.poke();
  }

  hide(): void {
    this.root.classList.add('hidden');
    this.dragging = false;
  }

  /** What is shown (top left, e.g. the switch to the position record). */
  setNote(note: string | null): void {
    this.note.classList.toggle('hidden', note === null);
    this.note.textContent = note ?? '';
  }

  /** Photo mode over the replay: the bar steps aside (and comes back as it was). */
  setSuspended(on: boolean): void {
    this.root.classList.toggle('suspended', on);
  }

  /** Clean picture (HUD mode none): hide everything until a tap / mouse move. */
  setClean(on: boolean): void {
    this.clean = on;
    this.refreshShown();
  }

  /** Any operation: show the bar and restart the hide timer. */
  poke(): void {
    this.idle = 0;
    this.shown = true;
    this.refreshShown();
  }

  /** Short text in the top centre (camera name, ±5 s). */
  flashToast(text: string): void {
    this.toast.textContent = text;
    this.toast.classList.remove('hidden');
    this.toastLeft = REPLAY.CAM_TOAST;
  }

  private refreshShown(): void {
    const on = this.shown && !this.clean;
    this.root.classList.toggle('bar-off', !on);
    this.root.classList.toggle('clean', this.clean);
  }

  private set(e: HTMLElement, v: string): void {
    if (this.cache.get(e) === v) return;
    this.cache.set(e, v);
    e.textContent = v;
  }

  update(v: ReplayBarView, realDt: number): void {
    if (!v.paused && !this.dragging) {
      this.idle += realDt;
      if (this.shown && this.idle >= REPLAY.BAR_HIDE) {
        this.shown = false;
        this.refreshShown();
      }
    }
    if (this.toastLeft > 0) {
      this.toastLeft -= realDt;
      if (this.toastLeft <= 0) this.toast.classList.add('hidden');
    }
    this.set(this.play, v.paused ? '▶' : '❚❚');
    this.set(this.tNow, fmtTime(Math.max(0, v.time)));
    this.set(this.tEnd, fmtTime(Math.max(0, v.duration)));
    this.set(this.speedBtn, v.speed);
    this.set(this.camBtn, `🎥 ${v.camera}`);
    this.set(this.hudBtn, v.hud);
    const f = `${((v.duration > 0 ? Math.min(1, Math.max(0, v.time / v.duration)) : 0) * 100).toFixed(2)}%`;
    if (this.cache.get(this.fill) !== f) {
      this.cache.set(this.fill, f);
      this.fill.style.width = f;
      this.knob.style.left = f;
    }
    this.seek.classList.toggle('seeking', v.seeking);
  }
}
