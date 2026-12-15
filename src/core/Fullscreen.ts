// Fullscreen state (Fullscreen API with the webkit-prefixed fallback, PC / Android). No DOM globals: the
// document and the display-mode probes are passed in, so the state logic runs in tests/fullscreen.test.ts.
// An installed PWA in a window (display-mode standalone: PC, Android) can still go fullscreen through the API,
// so it keeps the button. No button only when the screen is already full (display-mode fullscreen, F11) or
// for an app without the API (iPhone home-screen PWA). iPhone Safari (no API, not installed): the button
// stays and the UI shows a hint.

export interface FsElement {
  requestFullscreen?: (options?: { navigationUI?: 'auto' | 'hide' | 'show' }) => Promise<void> | void;
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export interface FsDocument {
  readonly documentElement: FsElement;
  readonly fullscreenElement?: unknown;
  readonly webkitFullscreenElement?: unknown;
  readonly fullscreenEnabled?: boolean;
  readonly webkitFullscreenEnabled?: boolean;
  exitFullscreen?: () => Promise<void> | void;
  webkitExitFullscreen?: () => Promise<void> | void;
  addEventListener(type: string, cb: () => void): void;
}

/** Display-mode probes (matchMedia / navigator.standalone). */
export interface DisplayProbe {
  displayStandalone(): boolean;
  displayFullscreen(): boolean;
  navigatorStandalone(): boolean;
  /** Subscribe to display-mode changes (optional). */
  onChange?(cb: () => void): void;
}

/**
 * available: API usable (or in API fullscreen now). standalone: no button (already fullscreen, or an
 * installed app without the API). unsupported: no API in a browser tab (button → hint).
 */
export type FullscreenMode = 'available' | 'standalone' | 'unsupported';

export interface FullscreenEnv {
  apiSupported: boolean;
  /** The document is in API fullscreen now. */
  active: boolean;
  displayStandalone: boolean;
  /** `(display-mode: fullscreen)`: a fullscreen PWA or the browser's own F11 fullscreen. */
  displayFullscreen: boolean;
  navigatorStandalone: boolean;
}

export function fullscreenMode(e: FullscreenEnv): FullscreenMode {
  // in API fullscreen (Chromium then also matches display-mode: fullscreen): always offer the way out
  if (e.active) return 'available';
  // already full (fullscreen PWA / the browser's F11) — nothing to toggle
  if (e.displayFullscreen) return 'standalone';
  // the API works in a windowed app too (PC / Android PWA in display-mode standalone)
  if (e.apiSupported) return 'available';
  // no API: an installed app (iPhone home screen) is as full as it gets; a browser tab gets the hint
  return e.displayStandalone || e.navigatorStandalone ? 'standalone' : 'unsupported';
}

export interface FullscreenView {
  /** Show the toggle button. */
  visible: boolean;
  /** In fullscreen now (the button reads "exit"). */
  active: boolean;
}

export function fullscreenView(mode: FullscreenMode, active: boolean): FullscreenView {
  return { visible: mode !== 'standalone', active };
}

export function fullscreenApiSupported(doc: FsDocument): boolean {
  const el = doc.documentElement;
  const api = typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function';
  // fullscreenEnabled is false in an iframe without allow="fullscreen" (and on iPhone)
  const enabled = doc.fullscreenEnabled ?? doc.webkitFullscreenEnabled ?? true;
  return api && enabled !== false;
}

export function fullscreenActive(doc: FsDocument): boolean {
  return !!(doc.fullscreenElement ?? doc.webkitFullscreenElement);
}

/** A key typed into a text field is not a shortcut. */
export function isTypingTarget(t: unknown): boolean {
  if (!t || typeof t !== 'object') return false;
  const e = t as { tagName?: unknown; isContentEditable?: unknown };
  const tag = typeof e.tagName === 'string' ? e.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.isContentEditable === true;
}

export interface FsKeyEvent {
  code: string;
  repeat: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  target: unknown;
}

/** The fullscreen shortcut: `key` alone, not repeated, not typed into a text field. */
export function isFullscreenKey(e: FsKeyEvent, key: string): boolean {
  return e.code === key && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target);
}

/** What a toggle did: asked to enter / exit, or nothing (installed app, or no API → the UI shows a hint). */
export type FullscreenToggle = 'enter' | 'exit' | 'standalone' | 'unsupported';

function settle(r: Promise<void> | void, fail: (e: unknown) => void): void {
  if (r && typeof (r as Promise<void>).then === 'function') (r as Promise<void>).then(undefined, fail);
}

export class FullscreenController {
  private readonly listeners = new Set<(v: FullscreenView) => void>();
  /** A request / exit was refused (no user gesture, permissions policy …). */
  onFail: (e: unknown) => void = () => {};

  constructor(
    private readonly doc: FsDocument,
    private readonly probe: DisplayProbe,
  ) {
    // Esc / the browser's own UI leave fullscreen without us: these events keep the buttons in step
    const fire = () => this.emit();
    doc.addEventListener('fullscreenchange', fire);
    doc.addEventListener('webkitfullscreenchange', fire);
    doc.addEventListener('fullscreenerror', fire);
    doc.addEventListener('webkitfullscreenerror', fire);
    probe.onChange?.(fire);
  }

  get active(): boolean {
    return fullscreenActive(this.doc);
  }

  get mode(): FullscreenMode {
    const p = this.probe;
    return fullscreenMode({
      apiSupported: fullscreenApiSupported(this.doc),
      active: this.active,
      displayStandalone: p.displayStandalone(),
      displayFullscreen: p.displayFullscreen(),
      navigatorStandalone: p.navigatorStandalone(),
    });
  }

  get view(): FullscreenView {
    return fullscreenView(this.mode, this.active);
  }

  /** Called on every fullscreen / display-mode change (not at subscription). */
  onChange(cb: (v: FullscreenView) => void): void {
    this.listeners.add(cb);
  }

  /** Must run inside a user gesture (click / keydown handler). */
  toggle(): FullscreenToggle {
    const doc = this.doc;
    const fail = (e: unknown) => {
      this.onFail(e);
      this.emit();
    };
    if (this.active) {
      try {
        settle(doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen?.(), fail);
      } catch (e) {
        fail(e);
      }
      return 'exit';
    }
    const m = this.mode;
    if (m !== 'available') return m;
    const el = doc.documentElement;
    try {
      settle(el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.(), fail);
    } catch (e) {
      fail(e);
    }
    return 'enter';
  }

  private emit(): void {
    const v = this.view;
    for (const cb of this.listeners) cb(v);
  }
}
