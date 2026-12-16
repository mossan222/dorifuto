// On-screen touch controls (SPEC 3.8): steer pad ◀ ▶ (bottom left, slide across to switch), DRIFT +
// BRAKE (bottom right), ↺ retry and AUTO-accel toggle (top right); v1.6 VIEW (3rd / 1st person, left of the
// top row, while driving only: docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.10). Pointer Events, tracked per pointerId
// in Input.touch (core/TouchRouter), so the left and right hands never interfere. Shown on coarse-pointer
// devices, after the first touch, or with ?touch=1 (?touch=0 disables it). Adds `touch-ui` to <body>
// for the responsive HUD layout.
import type { Input } from '../core/Input';
import { WreckTap, type TouchZone } from '../core/TouchRouter';

/** Overlays that scroll by touch when they do not fit (phones in landscape); everything else blocks scrolling. */
const SCROLLABLE = '.allow-scroll, .menu-box, .lobby-box, .result, .select-screen';

export interface TouchControlsOptions {
  /** true / false = forced by ?touch=1 / ?touch=0; null = auto (coarse pointer or the first touch). */
  forced: boolean | null;
  /** Saved auto-accel setting. */
  autoAccel: boolean;
  onAutoAccelChange(on: boolean): void;
}

function div(parent: HTMLElement, cls: string, html = ''): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = html;
  parent.appendChild(d);
  return d;
}

export class TouchControls {
  enabled = false;
  autoAccel: boolean;
  private root: HTMLDivElement;
  private steer: HTMLDivElement;
  private steerL: HTMLDivElement;
  private steerR: HTMLDivElement;
  private pads: HTMLDivElement;
  private drift: HTMLDivElement;
  private brake: HTMLDivElement;
  private auto: HTMLDivElement;
  private view: HTMLDivElement;
  private steerRect: DOMRect | null = null;
  private driving = true;
  /** WRECKED: a tap / click anywhere retries (SPEC 3.8). */
  private readonly wreckTap = new WreckTap();
  private wreckTapped = false;
  private hiddenFor = false;
  private rearmWreck = false;

  constructor(
    ui: HTMLElement,
    private input: Input,
    private opts: TouchControlsOptions,
  ) {
    this.autoAccel = opts.autoAccel;
    this.root = div(ui, 'touch hidden');
    const top = div(this.root, 'touch-top');
    this.view = div(top, 'touch-btn touch-view');
    this.auto = div(top, 'touch-btn touch-auto');
    const pause = div(top, 'touch-btn touch-pause', '❚❚');
    const retry = div(top, 'touch-btn touch-retry', '↺');
    this.pads = div(this.root, 'touch-pads');
    this.steer = div(this.pads, 'touch-steer');
    this.steerL = div(this.steer, 'touch-steer-l', '◀');
    this.steerR = div(this.steer, 'touch-steer-r', '▶');
    const right = div(this.pads, 'touch-right');
    this.brake = div(right, 'touch-btn touch-brake', 'BRAKE');
    this.drift = div(right, 'touch-btn touch-drift', 'DRIFT');
    div(this.root, 'touch-portrait', '横向きでのプレイがおすすめです');

    this.bindHold(this.steer, 'steer');
    this.bindHold(this.drift, 'drift');
    this.bindHold(this.brake, 'brake');
    pause.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.input.pressVirtual('Escape');
    });
    retry.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.input.pressVirtual('KeyR');
    });
    this.view.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.input.pressVirtual('KeyV');
    });
    this.auto.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.autoAccel = !this.autoAccel;
      this.opts.onAutoAccelChange(this.autoAccel);
      this.refreshAuto();
    });
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());

    // WRECKED: any tap / click (outside the top buttons) retries on release; works with the touch UI off too
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.wreckTap.armed) return;
        if (e.target instanceof Element && e.target.closest('.touch-btn, .lil-gui, .no-wreck-tap')) return; // own buttons / debug panel / replay
        this.wreckTap.down(e.pointerId, performance.now() / 1000);
      },
      { capture: true },
    );
    const tapEnd = (e: PointerEvent): void => {
      if (this.wreckTap.up(e.pointerId)) this.wreckTapped = true;
    };
    window.addEventListener('pointerup', tapEnd, { capture: true });

    // the first real touch turns the UI on (touch laptops, desktop-class tablets)
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch') this.enable();
      },
      { capture: true },
    );
    // no scroll / pinch / double-tap zoom / long-press menus while playing
    // (SPEC 15.7: the ranking list scrolls — .allow-scroll)
    document.addEventListener(
      'touchmove',
      (e) => {
        if (e.target instanceof Element && e.target.closest(SCROLLABLE)) return;
        e.preventDefault();
      },
      { passive: false },
    );
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('dblclick', (e) => e.preventDefault());
    // never leave a button held down
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.release();
    });

    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    if (opts.forced === true || (opts.forced === null && coarse)) this.enable();
    this.refreshAuto();
    this.setView('chase');
  }

  /** VIEW button label: the current driving view. */
  setView(view: 'chase' | 'cockpit'): void {
    this.view.innerHTML = `VIEW<b>${view === 'cockpit' ? '1st' : '3rd'}</b>`;
    this.view.classList.toggle('on', view === 'cockpit');
  }

  /** Auto-accel applies (touch UI on and the setting on). */
  get autoAccelActive(): boolean {
    return this.enabled && this.autoAccel;
  }

  enable(): void {
    if (this.enabled || this.opts.forced === false) return;
    this.enabled = true;
    this.root.classList.remove('hidden');
    document.body.classList.add('touch-ui');
  }

  /** Driving pads only in READY / PLAYING (hidden for FINISH / RESULT so result buttons are free). */
  setDriving(on: boolean): void {
    if (on === this.driving) return;
    this.driving = on;
    this.pads.classList.toggle('hidden', !on);
    this.view.classList.toggle('hidden', !on);
    if (!on) this.release();
  }

  /** WRECKED on / off: arms the tap-to-retry (the driving pads are hidden by setDriving). */
  setWrecked(on: boolean): void {
    this.wreckTapped = false;
    this.rearmWreck = false;
    if (on) this.wreckTap.arm(performance.now() / 1000);
    else this.wreckTap.disarm();
  }

  /**
   * Replay / photo mode (docs/SPEC_REPLAY_AND_PHOTO.md): the whole touch UI steps aside and a suspended
   * WRECKED's tap-to-retry sleeps (re-armed on the way back).
   */
  setHidden(on: boolean): void {
    if (on === this.hiddenFor) return;
    this.hiddenFor = on;
    this.root.classList.toggle('touch-suspended', on);
    if (on) {
      this.release();
      this.rearmWreck = this.wreckTap.armed;
      this.wreckTap.disarm();
      this.wreckTapped = false;
    } else if (this.rearmWreck) {
      this.rearmWreck = false;
      this.wreckTap.arm(performance.now() / 1000);
    }
  }

  /** A retry tap happened since the last call. */
  takeWreckTap(): boolean {
    const t = this.wreckTapped;
    this.wreckTapped = false;
    return t;
  }

  /** Release every held touch button. */
  release(): void {
    this.input.releaseTouch();
    this.refresh();
  }

  private frac(e: PointerEvent): number {
    const r = this.steerRect;
    return r && r.width > 0 ? (e.clientX - r.left) / r.width : 0.5;
  }

  private bindHold(el: HTMLElement, zone: TouchZone): void {
    const t = this.input.touch;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        el.setPointerCapture(e.pointerId); // keep receiving moves / up even after sliding off
      } catch {
        // synthetic or already-released pointer
      }
      if (zone === 'steer') this.steerRect = el.getBoundingClientRect();
      t.down(e.pointerId, zone, zone === 'steer' ? this.frac(e) : 0.5);
      this.refresh();
    });
    if (zone === 'steer') {
      el.addEventListener('pointermove', (e) => {
        if (!t.has(e.pointerId)) return;
        t.move(e.pointerId, this.frac(e));
        this.refresh();
      });
    }
    const end = (e: PointerEvent): void => {
      if (!t.has(e.pointerId)) return;
      t.up(e.pointerId);
      this.refresh();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
  }

  private refresh(): void {
    const t = this.input.touch;
    this.steerL.classList.toggle('on', t.left);
    this.steerR.classList.toggle('on', t.right);
    this.drift.classList.toggle('on', t.drift);
    this.brake.classList.toggle('on', t.brake);
  }

  private refreshAuto(): void {
    this.auto.classList.toggle('on', this.autoAccel);
    this.auto.innerHTML = `AUTO<b>${this.autoAccel ? 'ON' : 'OFF'}</b>`;
  }
}
