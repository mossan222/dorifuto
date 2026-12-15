// Fullscreen state (core/Fullscreen.ts): button visibility per environment, the label following the real
// state through fullscreenchange (Esc included), the webkit-prefixed fallback, iPhone (no API) and refusals.
import { describe, expect, it, vi } from 'vitest';
import { FULLSCREEN } from '../src/config/fullscreen';
import { Input } from '../src/core/Input';
import {
  FullscreenController,
  fullscreenApiSupported,
  fullscreenMode,
  fullscreenView,
  isFullscreenKey,
  isTypingTarget,
  type DisplayProbe,
  type FsDocument,
  type FullscreenEnv,
  type FullscreenView,
} from '../src/core/Fullscreen';

/** A document with the standard API (or only the webkit one) that switches on the next tick, like browsers. */
class FakeDoc extends EventTarget implements FsDocument {
  fullscreenElement?: unknown;
  webkitFullscreenElement?: unknown;
  fullscreenEnabled?: boolean;
  webkitFullscreenEnabled?: boolean;
  documentElement: FsDocument['documentElement'] = {};
  exitFullscreen?: () => Promise<void>;
  webkitExitFullscreen?: () => void;
  requests = 0;
  exits = 0;

  constructor(kind: 'standard' | 'webkit' | 'none', private refuse = false) {
    super();
    const root = { tag: 'HTML' };
    if (kind === 'standard') {
      this.fullscreenElement = null;
      this.fullscreenEnabled = true;
      this.documentElement.requestFullscreen = () => {
        this.requests++;
        if (this.refuse) return Promise.reject(new TypeError('Permissions check failed'));
        return Promise.resolve().then(() => this.set(root));
      };
      this.exitFullscreen = () => {
        this.exits++;
        return Promise.resolve().then(() => this.set(null));
      };
    } else if (kind === 'webkit') {
      this.webkitFullscreenElement = null;
      this.webkitFullscreenEnabled = true;
      this.documentElement.webkitRequestFullscreen = () => {
        this.requests++;
        queueMicrotask(() => this.set(root));
      };
      this.webkitExitFullscreen = () => {
        this.exits++;
        queueMicrotask(() => this.set(null));
      };
    }
  }

  /** The browser changed the state (our request, Esc, its own UI). */
  set(el: unknown): void {
    if ('fullscreenElement' in this && this.fullscreenEnabled !== undefined) {
      this.fullscreenElement = el;
      this.dispatchEvent(new Event('fullscreenchange'));
    } else {
      this.webkitFullscreenElement = el;
      this.dispatchEvent(new Event('webkitfullscreenchange'));
    }
  }
}

function probe(o: Partial<Record<'standalone' | 'fullscreen' | 'nav', boolean>> = {}): DisplayProbe & { fire(): void; state: typeof o } {
  const state = { ...o };
  let cb: (() => void) | null = null;
  return {
    state,
    displayStandalone: () => state.standalone === true,
    displayFullscreen: () => state.fullscreen === true,
    navigatorStandalone: () => state.nav === true,
    onChange: (f) => {
      cb = f;
    },
    fire: () => cb?.(),
  };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

const env = (o: Partial<FullscreenEnv>): FullscreenEnv => ({
  apiSupported: true,
  active: false,
  displayStandalone: false,
  displayFullscreen: false,
  navigatorStandalone: false,
  ...o,
});

describe('fullscreenMode / fullscreenView', () => {
  it('PC / Android browser: available, button shown', () => {
    expect(fullscreenMode(env({}))).toBe('available');
    expect(fullscreenView('available', false)).toEqual({ visible: true, active: false });
  });

  it('PC / Android PWA in a window (display-mode standalone + API): available, button shown', () => {
    const m = fullscreenMode(env({ displayStandalone: true }));
    expect(m).toBe('available');
    expect(fullscreenView(m, false)).toEqual({ visible: true, active: false });
  });

  it('no button when already full (fullscreen PWA / F11) or an installed app without the API (iPhone)', () => {
    const cases = [
      env({ displayFullscreen: true }),
      env({ displayFullscreen: true, displayStandalone: true }),
      env({ navigatorStandalone: true, apiSupported: false }),
      env({ displayStandalone: true, apiSupported: false }),
    ];
    for (const e of cases) {
      expect(fullscreenMode(e)).toBe('standalone');
      expect(fullscreenView(fullscreenMode(e), false).visible).toBe(false);
    }
  });

  it('in API fullscreen the exit button always shows (Chromium also matches display-mode: fullscreen then)', () => {
    const m = fullscreenMode(env({ active: true, displayFullscreen: true }));
    expect(m).toBe('available');
    expect(fullscreenView(m, true)).toEqual({ visible: true, active: true });
  });

  it('iPhone Safari (no element fullscreen): unsupported, the button stays for the hint', () => {
    expect(fullscreenMode(env({ apiSupported: false }))).toBe('unsupported');
    expect(fullscreenView('unsupported', false).visible).toBe(true);
  });

  it('API detection: standard, webkit-only, none, and disabled by fullscreenEnabled = false', () => {
    expect(fullscreenApiSupported(new FakeDoc('standard'))).toBe(true);
    expect(fullscreenApiSupported(new FakeDoc('webkit'))).toBe(true);
    expect(fullscreenApiSupported(new FakeDoc('none'))).toBe(false);
    const d = new FakeDoc('standard');
    d.fullscreenEnabled = false; // iframe without allow="fullscreen"
    expect(fullscreenApiSupported(d)).toBe(false);
  });
});

describe('FullscreenController', () => {
  it('toggle enters, the change event syncs the view, toggle again exits', async () => {
    const doc = new FakeDoc('standard');
    const c = new FullscreenController(doc, probe());
    const seen: FullscreenView[] = [];
    c.onChange((v) => seen.push(v));
    expect(c.view).toEqual({ visible: true, active: false });
    expect(c.toggle()).toBe('enter');
    expect(doc.requests).toBe(1);
    await flush();
    expect(c.active).toBe(true);
    expect(seen.at(-1)).toEqual({ visible: true, active: true });
    expect(c.toggle()).toBe('exit');
    await flush();
    expect(doc.exits).toBe(1);
    expect(seen.at(-1)).toEqual({ visible: true, active: false });
  });

  it('Esc (the browser leaves fullscreen by itself) is picked up: no stale "exit" label', async () => {
    const doc = new FakeDoc('standard');
    const c = new FullscreenController(doc, probe());
    const seen: FullscreenView[] = [];
    c.onChange((v) => seen.push(v));
    c.toggle();
    await flush();
    doc.set(null); // Esc
    expect(seen.at(-1)).toEqual({ visible: true, active: false });
    expect(c.toggle()).toBe('enter'); // next press enters again (not a second exit)
    expect(doc.requests).toBe(2);
    expect(doc.exits).toBe(0);
  });

  it('webkit-prefixed API (older Safari / iPad): webkitRequestFullscreen + webkitfullscreenchange', async () => {
    const doc = new FakeDoc('webkit');
    const c = new FullscreenController(doc, probe());
    const seen: FullscreenView[] = [];
    c.onChange((v) => seen.push(v));
    expect(c.toggle()).toBe('enter');
    await flush();
    expect(seen.at(-1)?.active).toBe(true);
    expect(c.toggle()).toBe('exit');
    await flush();
    expect(doc.exits).toBe(1);
    expect(seen.at(-1)?.active).toBe(false);
  });

  it('iPhone Safari: toggle reports unsupported without throwing or calling anything', () => {
    const doc = new FakeDoc('none');
    const c = new FullscreenController(doc, probe());
    expect(c.view).toEqual({ visible: true, active: false });
    expect(() => c.toggle()).not.toThrow();
    expect(c.toggle()).toBe('unsupported');
  });

  it('PC PWA window (standalone + API): button shown, toggle enters and exits', async () => {
    const doc = new FakeDoc('standard');
    const c = new FullscreenController(doc, probe({ standalone: true }));
    expect(c.view).toEqual({ visible: true, active: false });
    expect(c.toggle()).toBe('enter');
    await flush();
    expect(c.view).toEqual({ visible: true, active: true });
    expect(c.toggle()).toBe('exit');
    await flush();
    expect(doc.requests).toBe(1);
    expect(doc.exits).toBe(1);
    expect(c.active).toBe(false);
  });

  it('iPhone home-screen app (no API): hidden and toggle does nothing', () => {
    const doc = new FakeDoc('none');
    const c = new FullscreenController(doc, probe({ nav: true, standalone: true }));
    expect(c.view.visible).toBe(false);
    expect(c.toggle()).toBe('standalone');
  });

  it('already full (display-mode fullscreen): hidden and toggle does nothing; a display-mode change re-renders', () => {
    const doc = new FakeDoc('standard');
    const p = probe({ fullscreen: true });
    const c = new FullscreenController(doc, p);
    expect(c.view.visible).toBe(false);
    expect(c.toggle()).toBe('standalone');
    expect(doc.requests).toBe(0);
    const seen: FullscreenView[] = [];
    c.onChange((v) => seen.push(v));
    p.state.fullscreen = false;
    p.fire();
    expect(seen.at(-1)).toEqual({ visible: true, active: false });
  });

  it('a refused request (no user gesture / policy) calls onFail, never throws, state stays off', async () => {
    const doc = new FakeDoc('standard', true);
    const c = new FullscreenController(doc, probe());
    const fail = vi.fn();
    c.onFail = fail;
    expect(c.toggle()).toBe('enter');
    await flush();
    expect(fail).toHaveBeenCalledTimes(1);
    expect(c.active).toBe(false);
  });
});

describe('F key', () => {
  const ev = (o: Partial<Parameters<typeof isFullscreenKey>[0]> = {}) => ({ code: FULLSCREEN.KEY, repeat: false, ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'BODY' }, ...o });

  it('PC PWA window (standalone + API): F enters and F again exits', async () => {
    const doc = new FakeDoc('standard');
    const c = new FullscreenController(doc, probe({ standalone: true }));
    const press = (e = ev()) => {
      if (isFullscreenKey(e, FULLSCREEN.KEY)) c.toggle();
    };
    press();
    await flush();
    expect(c.active).toBe(true);
    press(ev({ repeat: true })); // auto-repeat does not flip it back
    press(ev({ ctrlKey: true })); // Ctrl+F is the browser's find
    await flush();
    expect(c.active).toBe(true);
    press();
    await flush();
    expect(c.active).toBe(false);
    expect(doc.requests).toBe(1);
    expect(doc.exits).toBe(1);
  });

  it('F typed into a text field is not the shortcut; other keys are not either', () => {
    expect(isFullscreenKey(ev({ target: { tagName: 'INPUT' } }), FULLSCREEN.KEY)).toBe(false);
    expect(isFullscreenKey(ev({ code: 'KeyG' }), FULLSCREEN.KEY)).toBe(false);
    expect(isFullscreenKey(ev(), FULLSCREEN.KEY)).toBe(true);
  });

  it('ignored while typing in a text field', () => {
    expect(isTypingTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isTypingTarget({ tagName: 'textarea' })).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: false })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it('F is not a "press any key" on the title', () => {
    const t = new EventTarget();
    const inp = new Input(t);
    t.dispatchEvent(Object.assign(new Event('keydown'), { code: FULLSCREEN.KEY, repeat: false }));
    expect(inp.anyPressed()).toBe(true);
    expect(inp.anyPressedExcept(FULLSCREEN.KEY)).toBe(false);
    expect(inp.anyPressedExcept('Escape', FULLSCREEN.KEY)).toBe(false);
    t.dispatchEvent(Object.assign(new Event('keydown'), { code: 'Enter', repeat: false }));
    expect(inp.anyPressedExcept('Escape', FULLSCREEN.KEY)).toBe(true);
  });
});
