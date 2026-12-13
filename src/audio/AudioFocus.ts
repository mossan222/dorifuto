// Background audio policy (SPEC 7.1 v1.4): the sound must stop whenever the page is not in front — tab
// switch / minimised (visibilitychange → document.hidden), the app sent to the background on a phone
// (pagehide, and visibilitychange on iOS / Android), the window losing focus (blur) — in every state
// (TITLE, a run, a room race, RESULT). In the background the master is cut at once and the AudioContext
// suspended; back in front it is resumed unless the game is paused (PAUSED keeps the master muted on its
// own, AudioEngine.setMuted). No Web Audio / DOM dependency: the sink and the events are injected
// (tests/audioFocus.test.ts).

export interface AudioFocusSink {
  /** Cut the master at once (no fade: nothing may keep sounding while suspending). */
  silence(on: boolean): void;
  suspend(): void;
  resume(): void;
}

export type FocusEvent = 'hidden' | 'visible' | 'pagehide' | 'pageshow' | 'blur' | 'focus';

export class AudioFocus {
  private hidden = false;
  private pageHidden = false;
  private blurred = false;
  private paused = false;
  /** Last decision (true = suspended). */
  private off = false;

  constructor(private readonly sink: AudioFocusSink) {}

  /** The page is out of view / not focused. */
  get background(): boolean {
    return this.hidden || this.pageHidden || this.blurred;
  }

  /** Whether the context should be running now. */
  get wantRunning(): boolean {
    return !this.background && !this.paused;
  }

  get suspended(): boolean {
    return this.off;
  }

  event(e: FocusEvent): void {
    switch (e) {
      case 'hidden':
        this.hidden = true;
        break;
      case 'visible':
        this.hidden = false;
        this.pageHidden = false;
        break;
      case 'pagehide':
        this.pageHidden = true;
        break;
      case 'pageshow':
        this.pageHidden = false;
        break;
      case 'blur':
        this.blurred = true;
        break;
      case 'focus':
        this.blurred = false;
        break;
    }
    this.apply();
  }

  /** PAUSED entered / left. */
  setPaused(on: boolean): void {
    this.paused = on;
    this.apply();
  }

  /** A user gesture in front: resume when it should run (browsers may refuse a resume without one). */
  gesture(): void {
    if (this.wantRunning) this.sink.resume();
  }

  private apply(): void {
    // the master is cut only for the background; PAUSED has its own (faded) mute
    this.sink.silence(this.background);
    this.off = !this.wantRunning;
    if (this.off) this.sink.suspend();
    else this.sink.resume();
  }
}

/** Hook the page events to `focus` (browser only). Returns the remover. */
export function bindAudioFocus(focus: AudioFocus, doc: Document = document, win: Window = window): () => void {
  const vis = () => focus.event(doc.hidden ? 'hidden' : 'visible');
  const on: Array<[EventTarget, string, () => void]> = [
    [doc, 'visibilitychange', vis],
    [win, 'pagehide', () => focus.event('pagehide')],
    [win, 'pageshow', () => focus.event('pageshow')],
    [win, 'blur', () => focus.event('blur')],
    [win, 'focus', () => focus.event('focus')],
    [win, 'pointerdown', () => focus.gesture()],
    [win, 'keydown', () => focus.gesture()],
  ];
  for (const [t, n, f] of on) t.addEventListener(n, f);
  if (doc.hidden) focus.event('hidden');
  return () => {
    for (const [t, n, f] of on) t.removeEventListener(n, f);
  };
}
