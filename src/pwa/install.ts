// Install guidance (SPEC 14.7): `installMode` (pure) and the browser side that keeps the
// beforeinstallprompt event for a button press. Nothing here runs at import time.
import { PWA } from '../config/pwa';

export type InstallMode = 'installed' | 'prompt' | 'ios-guide' | 'ios-safari-only' | 'unsupported';

export interface InstallEnv {
  ua: string;
  maxTouchPoints: number;
  /** matchMedia `(display-mode: standalone)` or `fullscreen`. */
  displayStandalone: boolean;
  /** iOS `navigator.standalone`. */
  navigatorStandalone?: boolean;
  /** A beforeinstallprompt event is held. */
  bipReceived: boolean;
  /** Started from the manifest's start_url (`?source=pwa`). */
  fromPwa?: boolean;
}

/** iPhone / iPod / iPad, including iPadOS reporting a Mac UA (touch points > 1). */
export function isIOS(ua: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
}

/** Other iOS browsers and in-app web views (cannot add to the home screen the Safari way). */
const IOS_NOT_SAFARI = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|YaBrowser|GSA\/|Line\/|FBAN|FBAV|Instagram|MicroMessenger|Twitter/;

export function installMode(env: InstallEnv): InstallMode {
  if (env.displayStandalone || env.navigatorStandalone || env.fromPwa) return 'installed';
  if (env.bipReceived) return 'prompt';
  if (isIOS(env.ua, env.maxTouchPoints)) {
    // in-app web views lack the "Safari/" token
    return !IOS_NOT_SAFARI.test(env.ua) && /Safari\//.test(env.ua) ? 'ios-guide' : 'ios-safari-only';
  }
  return 'unsupported';
}

/** Button label for a mode, null = no button. */
export function installLabel(mode: InstallMode): string | null {
  return mode === 'prompt' || mode === 'ios-guide' || mode === 'ios-safari-only' ? '📲 アプリとしてインストール' : null;
}

/** Auto-open the iOS guide: `ios-guide`, the N-th TITLE view or later, never shown before. */
export function shouldAutoGuide(mode: InstallMode, titleViews: number, shown: boolean): boolean {
  return mode === 'ios-guide' && !shown && titleViews >= PWA.GUIDE_AUTO_FROM_VIEW;
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Browser side: holds the BIP, tracks `appinstalled` / display-mode, notifies on mode changes. */
export class InstallController {
  private bip: BeforeInstallPromptEvent | null = null;
  private installedNow = false;
  private listeners = new Set<(m: InstallMode) => void>();
  private readonly fromPwa: boolean;
  mode: InstallMode;

  constructor() {
    this.fromPwa = new URLSearchParams(location.search).get('source') === 'pwa';
    this.mode = this.compute();
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault(); // never the browser's own mini-infobar: only our button prompts
      this.bip = e as BeforeInstallPromptEvent;
      this.refresh();
    });
    window.addEventListener('appinstalled', () => {
      this.bip = null;
      this.installedNow = true;
      this.refresh();
    });
    for (const q of ['(display-mode: standalone)', '(display-mode: fullscreen)']) {
      matchMedia(q).addEventListener?.('change', () => this.refresh());
    }
  }

  get standalone(): boolean {
    return this.isDisplayStandalone() || (navigator as { standalone?: boolean }).standalone === true;
  }

  onChange(cb: (m: InstallMode) => void): void {
    this.listeners.add(cb);
  }

  /** `prompt` mode: show the browser's install dialog. False when there is nothing to prompt. */
  async prompt(): Promise<boolean> {
    const e = this.bip;
    if (!e) return false;
    this.bip = null; // one prompt() per event
    try {
      await e.prompt();
      await e.userChoice;
    } catch {
      /* ignore */
    }
    this.refresh();
    return true;
  }

  /** Android / PC standalone: try a landscape lock (iOS cannot; failures are ignored). */
  lockLandscape(): void {
    if (!this.standalone) return;
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    try {
      o?.lock?.('landscape').catch(() => {});
    } catch {
      /* ignore */
    }
  }

  private isDisplayStandalone(): boolean {
    return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches;
  }

  private compute(): InstallMode {
    if (this.installedNow) return 'installed';
    return installMode({
      ua: navigator.userAgent,
      maxTouchPoints: navigator.maxTouchPoints ?? 0,
      displayStandalone: this.isDisplayStandalone(),
      navigatorStandalone: (navigator as { standalone?: boolean }).standalone === true,
      bipReceived: this.bip !== null,
      fromPwa: this.fromPwa,
    });
  }

  private refresh(): void {
    const m = this.compute();
    if (m === this.mode) return;
    this.mode = m;
    for (const cb of this.listeners) cb(m);
  }
}
