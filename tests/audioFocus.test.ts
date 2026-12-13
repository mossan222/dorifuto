// Background audio (SPEC 7.1 v1.4): tab switch / home screen / app switch / window blur silence and suspend
// the sound in every state; back in front it resumes unless the game is paused.
import { describe, expect, it } from 'vitest';
import { AudioFocus, bindAudioFocus, type AudioFocusSink } from '../src/audio/AudioFocus';

function sink() {
  const s = { running: true, silent: false, calls: [] as string[] };
  const k: AudioFocusSink = {
    silence: (on) => {
      s.silent = on;
    },
    suspend: () => {
      s.running = false;
      s.calls.push('suspend');
    },
    resume: () => {
      s.running = true;
      s.calls.push('resume');
    },
  };
  return { s, focus: new AudioFocus(k) };
}

describe('AudioFocus', () => {
  for (const [hide, show] of [
    ['hidden', 'visible'],
    ['pagehide', 'pageshow'],
    ['blur', 'focus'],
  ] as const) {
    it(`${hide} → silent + suspended; ${show} → resumed`, () => {
      const { s, focus } = sink();
      focus.event(hide);
      expect(s.silent).toBe(true);
      expect(s.running).toBe(false);
      expect(focus.suspended).toBe(true);
      focus.event(show);
      expect(s.silent).toBe(false);
      expect(s.running).toBe(true);
    });
  }

  it('stays suspended until every background reason is gone (hidden + blur)', () => {
    const { s, focus } = sink();
    focus.event('blur');
    focus.event('hidden');
    focus.event('visible');
    expect(s.running).toBe(false);
    focus.event('focus');
    expect(s.running).toBe(true);
  });

  it('visible after a pagehide (bfcache / app switch) also counts as back', () => {
    const { s, focus } = sink();
    focus.event('pagehide');
    focus.event('hidden');
    focus.event('visible');
    expect(s.running).toBe(true);
  });

  it('paused: back in front stays suspended until the pause ends', () => {
    const { s, focus } = sink();
    focus.event('hidden');
    focus.setPaused(true); // the game pauses a run when the tab is hidden
    focus.event('visible');
    expect(s.silent).toBe(false);
    expect(s.running).toBe(false);
    focus.gesture(); // a tap on the pause menu does not resume either
    expect(s.running).toBe(false);
    focus.setPaused(false);
    expect(s.running).toBe(true);
  });

  it('a gesture in front retries the resume (refused without one on some browsers)', () => {
    const { s, focus } = sink();
    focus.event('hidden');
    focus.event('visible');
    s.running = false; // the browser refused
    focus.gesture();
    expect(s.running).toBe(true);
    focus.event('hidden');
    s.calls.length = 0;
    focus.gesture();
    expect(s.calls).toEqual([]);
  });

  it('bindAudioFocus wires the page events (and starts hidden when the page is)', () => {
    const doc = new EventTarget() as EventTarget & { hidden: boolean };
    doc.hidden = true;
    const win = new EventTarget();
    const { s, focus } = sink();
    const off = bindAudioFocus(focus, doc as unknown as Document, win as unknown as Window);
    expect(s.running).toBe(false);
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(s.running).toBe(true);
    win.dispatchEvent(new Event('pagehide'));
    expect(s.running).toBe(false);
    win.dispatchEvent(new Event('pageshow'));
    win.dispatchEvent(new Event('blur'));
    expect(s.running).toBe(false);
    win.dispatchEvent(new Event('focus'));
    expect(s.running).toBe(true);
    off();
    win.dispatchEvent(new Event('blur'));
    expect(s.running).toBe(true);
  });
});
