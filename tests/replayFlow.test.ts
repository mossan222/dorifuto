// v1.8 (docs/SPEC_REPLAY_AND_PHOTO.md 2.3 / 3.4 / 3.5 / 6.1): REPLAY over RESULT comes back without entering
// RESULT again (no second result screen build / ranking send), and the photo watermark layout / text.
import { describe, expect, it } from 'vitest';
import { PHOTO } from '../src/config/photo';
import type { Game, StateName } from '../src/core/Game';
import { StateMachine } from '../src/core/StateMachine';
import { ReplayState } from '../src/states/ReplayState';
import { ResultState } from '../src/states/ResultState';
import { WreckedState } from '../src/states/WreckedState';
import { photoFileName } from '../src/ui/photoCapture';
import { watermarkInfo, watermarkLayout } from '../src/ui/watermark';

/** Just enough of Game for RESULT / WRECKED / REPLAY, counting the calls that must not repeat. */
function stubGame() {
  const n = { resultShow: 0, resultHide: 0, resultShown: 0, replayEnter: 0, replayExit: 0, steps: 0, ranking: 0, wreckedEnter: 0 };
  const pressed = new Set<string>();
  const g = {
    course: { name: 'BAYSIDE', timeLimit: 120 },
    result: { mode: 'survival' },
    mpRace: null,
    mpRetired: false,
    bot: false,
    sim: { run: { outcome: 'crash' } },
    input: {
      wasPressed: (c: string) => pressed.has(c),
      sample: () => {},
    },
    hud: { showCenter: () => {}, showWrecked: () => {} },
    touchUi: {
      setWrecked: (on: boolean) => {
        if (on) n.wreckedEnter++;
      },
      takeWreckTap: () => false,
    },
    resultScreen: {
      show: () => n.resultShow++,
      hide: () => n.resultHide++,
    },
    online: {
      resultShown: () => n.resultShown++,
      openRanking: () => n.ranking++,
    },
    lastReplay: {},
    replay: {
      enter: () => n.replayEnter++,
      exit: () => n.replayExit++,
      fixedStep: () => n.steps++,
      update: () => {},
    },
    stepRace: () => {},
    finishCruise: () => ({ throttle: 0, brake: 0, steer: 0, drift: false }),
    openLastReplay: () => {
      fsm.suspend('replay');
      return true;
    },
    nextCourse: () => {},
    toTitle: () => {},
    retry: () => {},
  };
  const fsm = new StateMachine<Game, StateName>(g as unknown as Game).add(ResultState).add(ReplayState).add(WreckedState);
  (g as unknown as { fsm: typeof fsm }).fsm = fsm;
  const press = (code: string) => {
    pressed.clear();
    pressed.add(code);
    fsm.update(1 / 60, 1 / 60);
    pressed.clear();
  };
  return { g, fsm, n, press };
}

describe('REPLAY over RESULT / WRECKED (suspend / resume)', () => {
  it('RESULT [Y] → REPLAY → back: the result is built and sent once', () => {
    const { fsm, n, press } = stubGame();
    fsm.change('result');
    expect(n).toMatchObject({ resultShow: 1, resultShown: 1 });
    press('KeyY');
    expect(fsm.current).toBe('replay');
    expect(fsm.underneath).toBe('result');
    expect(n.replayEnter).toBe(1);
    // RESULT's autopilot stands still under the replay; the replay steps instead
    fsm.fixedUpdate(1 / 120);
    expect(n.steps).toBe(1);
    // the replay's own keys never reach RESULT (Enter / Esc / L)
    press('Enter');
    press('KeyL');
    expect(fsm.current).toBe('replay');
    expect(n.ranking).toBe(0);
    fsm.resume();
    expect(fsm.current).toBe('result');
    expect(n).toMatchObject({ resultShow: 1, resultShown: 1, resultHide: 0, replayExit: 1 });
    // and again
    press('KeyY');
    fsm.resume();
    expect(n).toMatchObject({ resultShow: 1, resultShown: 1, replayEnter: 2, replayExit: 2 });
  });

  it('a state change while replaying leaves both (the replay restores first)', () => {
    const { fsm, n, press } = stubGame();
    fsm.change('result');
    press('KeyY');
    fsm.change('result');
    expect(n.replayExit).toBe(1);
    expect(n.resultHide).toBe(1);
    expect(fsm.underneath).toBeNull();
  });

  it('WRECKED → REPLAY → back: no second enter (banner / retry tap stay as they were)', () => {
    const { fsm, n } = stubGame();
    fsm.change('wrecked');
    expect(n.wreckedEnter).toBe(1);
    fsm.suspend('replay');
    fsm.resume();
    expect(fsm.current).toBe('wrecked');
    expect(n.wreckedEnter).toBe(1);
  });
});

describe('photo watermark (3.5)', () => {
  const shapes: [number, number][] = [
    [1920, 1080],
    [1080, 1920],
    [2340, 1080], // 19.5:9 phone, landscape
    [1080, 2340],
    [667, 375],
    [375, 667],
    [800, 360],
    [3840, 2160],
    [120, 80], // tiny
  ];
  it('always inside the image, bottom right, margin = short side × MARGIN', () => {
    for (const [w, h] of shapes) {
      for (const info of [true, false]) {
        const r = watermarkLayout(w, h, info);
        const m = Math.round(Math.min(w, h) * PHOTO.WATERMARK.MARGIN);
        expect(r.x, `${w}x${h}`).toBeGreaterThanOrEqual(m - 1e-9);
        expect(r.y).toBeGreaterThanOrEqual(m - 1e-9);
        expect(r.x + r.w).toBeCloseTo(w - m, 6);
        expect(r.y + r.h).toBeCloseTo(h - m, 6);
        expect(r.w).toBeLessThanOrEqual(w * PHOTO.WATERMARK.MAX_W + 1e-6);
        expect(r.big).toBeGreaterThan(r.small);
        if (info) expect(r.info).toBeGreaterThan(0);
        else expect(r.info).toBe(0);
      }
    }
    // a normal screen: the logo is SHORT × LOGO tall (≥ LOGO_MIN)
    const r = watermarkLayout(1920, 1080, true);
    expect(r.small + r.big).toBeCloseTo(Math.max(PHOTO.WATERMARK.LOGO_MIN, 1080 * PHOTO.WATERMARK.LOGO), 6);
    expect(watermarkLayout(667, 375, false).small + watermarkLayout(667, 375, false).big).toBeCloseTo(PHOTO.WATERMARK.LOGO_MIN, 6);
  });

  it('second line (game time format): course · time / DNF / CRASH / 👑 name time / the course only when paused', () => {
    expect(watermarkInfo('BAYSIDE HIGHWAY', { origin: 'pb', timeMs: 62345, outcome: 'goal' })).toBe('BAYSIDE HIGHWAY  ·  1:02.34');
    expect(watermarkInfo('BAYSIDE HIGHWAY', { origin: 'last', timeMs: 120000, outcome: 'dnf' })).toBe('BAYSIDE HIGHWAY  ·  DNF');
    expect(watermarkInfo('BAYSIDE HIGHWAY', { origin: 'last', timeMs: null, outcome: 'crash' })).toBe('BAYSIDE HIGHWAY  ·  CRASH');
    expect(watermarkInfo('BAYSIDE HIGHWAY', { origin: 'last', timeMs: null, outcome: 'courseOut' })).toBe('BAYSIDE HIGHWAY  ·  COURSE OUT');
    expect(watermarkInfo('MOONRIDGE', { origin: 'top', timeMs: 61234, outcome: 'goal', name: 'ACE' })).toBe('MOONRIDGE  ·  👑 ACE 1:01.23');
    expect(watermarkInfo('MOONRIDGE', { origin: 'pause', timeMs: null })).toBe('MOONRIDGE');
  });

  it('file name: HDA_<courseId>_<yyyymmdd-hhmmss>.png', () => {
    expect(photoFileName('bayside', new Date(2026, 11, 16, 9, 5, 7))).toBe('HDA_bayside_20261216-090507.png');
  });
});
