// Menu logic (TASKS 4-6 … 4-9): PAUSED as a suspend over PLAYING, settings steps, result statistics
// lines, debug-panel slider ranges.
import { describe, expect, it } from 'vitest';
import { StateMachine, type State } from '../src/core/StateMachine';
import { autoRange } from '../src/debug/DebugPanel';
import { statsLines } from '../src/ui/ResultScreen';
import { DEFAULT_SETTINGS } from '../src/save/SaveStore';
import { nextChoice, settingsChange, stepLevel } from '../src/ui/SettingsMenu';

type K = 'ready' | 'playing' | 'paused';

function machine() {
  const log: string[] = [];
  const mk = (name: K): State<null, K> => ({
    name,
    enter: (_c, from) => log.push(`enter ${name} from ${from}`),
    exit: (_c, to) => log.push(`exit ${name} to ${to}`),
  });
  const fsm = new StateMachine<null, K>(null).add(mk('ready')).add(mk('playing')).add(mk('paused'));
  return { fsm, log };
}

describe('StateMachine suspend / resume (PAUSED, TASKS 4-6)', () => {
  it('pause → resume keeps PLAYING without exit / re-enter', () => {
    const { fsm, log } = machine();
    fsm.change('playing');
    log.length = 0;
    fsm.suspend('paused');
    expect(fsm.current).toBe('paused');
    expect(fsm.underneath).toBe('playing');
    fsm.resume();
    expect(fsm.current).toBe('playing');
    expect(fsm.underneath).toBeNull();
    expect(log).toEqual(['enter paused from playing', 'exit paused to playing']);
  });

  it('retry from PAUSED exits both the overlay and the suspended state', () => {
    const { fsm, log } = machine();
    fsm.change('playing');
    fsm.suspend('paused');
    log.length = 0;
    fsm.change('ready');
    expect(fsm.current).toBe('ready');
    expect(fsm.underneath).toBeNull();
    expect(log).toEqual(['exit paused to ready', 'exit playing to ready', 'enter ready from paused']);
  });

  it('no double suspend', () => {
    const { fsm } = machine();
    fsm.change('playing');
    fsm.suspend('paused');
    fsm.suspend('ready');
    expect(fsm.current).toBe('paused');
  });
});

describe('settings steps (TASKS 4-9)', () => {
  it('levels move on the step grid and clamp to 0..1', () => {
    expect(stepLevel(0.8, 0.1, 1)).toBe(0.9);
    expect(stepLevel(0.9, 0.1, 1)).toBe(1);
    expect(stepLevel(1, 0.1, 1)).toBe(1);
    expect(stepLevel(0.1, 0.1, -1)).toBe(0);
    expect(stepLevel(0, 0.1, -1)).toBe(0);
    expect(stepLevel(1, 0.25, -1)).toBe(0.75);
    expect(stepLevel(0.33, 0.25, 1)).toBe(0.5); // off-grid values snap first
  });
});

describe('result statistics (TASKS 4-7)', () => {
  it('formats the two SPEC 9.4 lines', () => {
    const [a, b] = statsLines({
      maxSpeed: 241 / 3.6,
      driftCount: 7,
      driftTime: 9,
      mtCount: [2, 3, 1],
      nearMissCount: 9,
      maxCombo: 4,
      gatesHit: 3,
      gatesTotal: 3,
      contactsTraffic: 1,
      contactsWall: 2,
    });
    expect(a).toBe('最高速 241 km/h ／ ドリフト 7 回 ／ ミニターボ 青2・橙3・紫1');
    expect(b).toBe('ニアミス 9（最大コンボ ×4）／ ゲート 3/3 ／ 接触 一般車 1・壁 2');
  });

  it('v1.1 third line (TASKS 5-16): jumps, near-pins, bosozoku, HP left — each only when it applies', () => {
    const base = {
      maxSpeed: 50,
      driftCount: 0,
      driftTime: 0,
      mtCount: [0, 0, 0] as [number, number, number],
      nearMissCount: 0,
      maxCombo: 0,
      gatesHit: 0,
      gatesTotal: 3,
      contactsTraffic: 0,
      contactsWall: 0,
    };
    const thrill = { jumps: 1, cleanLandings: 1, maxAirTime: 1.1, wallPins: 3, razorPins: 1, bosozokuMet: true, bosozokuNearMiss: 2, hp: 1 };
    expect(statsLines(base).length).toBe(2); // records without v1.1 stats
    expect(statsLines({ ...base, thrill })[2]).toBe('ジャンプ 1（NICE LANDING 1）／ ニアピン 3（RAZOR 1）／ 暴走族 ×2 ／ 残り HP 1');
    expect(statsLines({ ...base, thrill: { ...thrill, jumps: 0, bosozokuMet: false, hp: null } })[2]).toBe('ニアピン 3（RAZOR 1）');
    // v1.3 gap stats (SPEC 9.4)
    expect(statsLines({ ...base, thrill: { ...thrill, jumps: 2, gapClears: 1, maxJumpDist: 96.6 } })[2]).toBe('ジャンプ 2（NICE LANDING 1・GAP 1・最長 97 m）／ ニアピン 3（RAZOR 1）／ 暴走族 ×2 ／ 残り HP 1');
  });
});

describe('debug panel ranges (TASKS 4-8)', () => {
  it('covers the value with a step two decades below it', () => {
    const q = autoRange(46);
    expect(q[0]).toBe(0);
    expect(q[1]).toBe(138);
    expect(q[2]).toBeCloseTo(0.1, 12);
    const r = autoRange(0.35);
    expect(r[0]).toBe(0);
    expect(r[1]).toBeCloseTo(1.05, 9);
    expect(r[2]).toBeCloseTo(0.001, 12);
    const [min, max] = autoRange(-18);
    expect(min).toBe(-54);
    expect(max).toBe(54);
    expect(autoRange(0)).toEqual([0, 1, 0.01]);
  });
});

describe('settings: v1.7 weather / rear view rows', () => {
  it('choice rows cycle both ways', () => {
    expect(nextChoice(['a', 'b', 'c'], 'c', 1)).toBe('a');
    expect(nextChoice(['a', 'b', 'c'], 'a', -1)).toBe('c');
    expect(settingsChange(DEFAULT_SETTINGS, 'weather', 1)).toEqual({ weather: 'rain' });
    expect(settingsChange({ ...DEFAULT_SETTINGS, weather: 'fog' }, 'weather', 1)).toEqual({ weather: 'clear' });
    expect(settingsChange(DEFAULT_SETTINGS, 'rearView', 1)).toEqual({ rearView: 'mirror' });
    expect(settingsChange(DEFAULT_SETTINGS, 'rearView', -1)).toEqual({ rearView: 'off' });
    expect(settingsChange(DEFAULT_SETTINGS, 'cameraView', 1)).toEqual({ cameraView: 'cockpit' });
  });

  it('the weather row does not change during a run (locked); the others still do', () => {
    expect(settingsChange(DEFAULT_SETTINGS, 'weather', 1, true)).toBeNull();
    expect(settingsChange(DEFAULT_SETTINGS, 'rearView', 1, true)).toEqual({ rearView: 'mirror' });
    expect(settingsChange(DEFAULT_SETTINGS, 'fovFx', 1, true)).toEqual({ fovFx: false });
  });
});
