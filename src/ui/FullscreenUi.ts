// Fullscreen buttons + F key + hint toast. Buttons sit on menu screens only (title corner, course select
// top right, pause menu, settings footer), never over a run. The label always follows the real state
// (fullscreenchange, so Esc / the browser UI are covered). Installed PC / Android apps in a window keep the
// button and F (core/Fullscreen.ts fullscreenMode); each switch re-measures the renderer (the
// cockpit layout and the HUD follow from the new size on the next frame).
import { FULLSCREEN } from '../config/fullscreen';
import type { Game } from '../core/Game';
import { FullscreenController, isFullscreenKey, type FsDocument, type FullscreenView } from '../core/Fullscreen';
import { isIOS } from '../pwa/install';
import { actionButton, el } from './dom';

interface FsButton {
  el: HTMLDivElement;
  short: boolean;
}

export class FullscreenUi {
  private readonly buttons: FsButton[] = [];
  private readonly toastEl: HTMLDivElement;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    ui: HTMLElement,
    readonly ctl: FullscreenController,
    private readonly ios: boolean,
  ) {
    this.toastEl = el(ui, 'fs-toast hidden');
    this.toastEl.setAttribute('role', 'status');
    ctl.onChange((v) => this.render(v));
    ctl.onFail = () => this.toast(FULLSCREEN.MSG_FAILED);
  }

  /** Add a toggle button to `slot`. `short`: compact label, no key hint. */
  attach(slot: HTMLElement, cls: string, short = false): HTMLDivElement {
    const b = actionButton(slot, '', () => this.toggle(), cls);
    // a button press is never also a "press any key" tap on the screen behind it
    b.addEventListener('click', (e) => e.stopPropagation());
    this.buttons.push({ el: b, short });
    this.render(this.ctl.view);
    return b;
  }

  /** Button / F key (inside the user gesture). */
  toggle(): void {
    const r = this.ctl.toggle();
    if (r === 'unsupported') this.toast(this.ios ? FULLSCREEN.MSG_IOS : FULLSCREEN.MSG_UNSUPPORTED);
  }

  toast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.toastEl.classList.add('hidden');
    }, FULLSCREEN.TOAST_MS);
  }

  private render(v: FullscreenView): void {
    for (const b of this.buttons) {
      const label = b.short ? (v.active ? FULLSCREEN.SHORT_EXIT : FULLSCREEN.SHORT_ENTER) : `${v.active ? FULLSCREEN.LABEL_EXIT : FULLSCREEN.LABEL_ENTER} <small>[F]</small>`;
      b.el.innerHTML = label;
      b.el.classList.toggle('hidden', !v.visible);
      b.el.classList.toggle('on', v.active);
      b.el.setAttribute('aria-pressed', v.active ? 'true' : 'false');
    }
  }
}

/** Wire the fullscreen toggle to the game's menus, the F key and the renderer. Called once from main.ts. */
export function setupFullscreen(game: Game, ui: HTMLElement): FullscreenUi {
  const DISPLAY_QUERIES = ['(display-mode: standalone)', '(display-mode: fullscreen)'];
  const mq = (q: string) => typeof matchMedia === 'function' && matchMedia(q).matches;
  const ctl = new FullscreenController(document as unknown as FsDocument, {
    displayStandalone: () => mq(DISPLAY_QUERIES[0]),
    displayFullscreen: () => mq(DISPLAY_QUERIES[1]),
    navigatorStandalone: () => (navigator as { standalone?: boolean }).standalone === true,
    onChange: (cb) => {
      if (typeof matchMedia !== 'function') return;
      for (const q of DISPLAY_QUERIES) matchMedia(q).addEventListener?.('change', cb);
    },
  });
  const fs = new FullscreenUi(ui, ctl, isIOS(navigator.userAgent, navigator.maxTouchPoints ?? 0));
  fs.attach(game.titleScreen.fsSlot, 'install-btn fs-btn');
  fs.attach(game.courseSelect.fsSlot, 'install-btn fs-btn', true);
  fs.attach(game.pauseMenu.fsSlot, 'result-btn fs-btn');
  fs.attach(game.settingsMenu.fsSlot, 'install-btn fs-btn');

  // the size settles a little after the event on some devices: measure now and again shortly after
  ctl.onChange(() => {
    for (const ms of FULLSCREEN.RESIZE_AFTER_MS) setTimeout(() => game.renderer.resize(), ms);
  });

  window.addEventListener('keydown', (e) => {
    if (isFullscreenKey(e, FULLSCREEN.KEY)) fs.toggle();
  });
  return fs;
}
