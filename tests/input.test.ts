// Input (SPEC 3.1 / 3.8): keyboard ramps, touch buttons per pointerId (multi-touch), steer-pad sliding,
// auto-accel (cancelled by brake), resets. Runs in Node: keyboard events are plain Events with a code.
import { describe, expect, it } from 'vitest';
import { Input } from '../src/core/Input';
import { TouchRouter } from '../src/core/TouchRouter';

const DT = 1 / 120;

function key(target: EventTarget, type: 'keydown' | 'keyup', code: string): void {
  target.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }));
}

function run(inp: Input, seconds: number): void {
  for (let i = 0; i < Math.round(seconds / DT); i++) inp.sample(DT);
}

function setup(): { t: EventTarget; inp: Input } {
  const t = new EventTarget();
  return { t, inp: new Input(t) };
}

describe('Input keyboard (SPEC 3.1)', () => {
  it('ramps throttle / steer from held keys and returns when released', () => {
    const { t, inp } = setup();
    key(t, 'keydown', 'KeyW');
    key(t, 'keydown', 'KeyA');
    run(inp, 0.5);
    expect(inp.drive.throttle).toBe(1);
    expect(inp.drive.steer).toBe(-1);
    expect(inp.wasPressed('KeyW')).toBe(true);
    inp.endFrame();
    expect(inp.wasPressed('KeyW')).toBe(false);
    key(t, 'keyup', 'KeyW');
    key(t, 'keyup', 'KeyA');
    run(inp, 0.5);
    expect(inp.drive.throttle).toBe(0);
    expect(inp.drive.steer).toBe(0);
  });

  it('pressVirtual works like a one-frame key press', () => {
    const { inp } = setup();
    inp.pressVirtual('KeyR');
    expect(inp.wasPressed('KeyR')).toBe(true);
    inp.endFrame();
    expect(inp.wasPressed('KeyR')).toBe(false);
  });
});

describe('TouchRouter (SPEC 3.8)', () => {
  it('steer pad: side of the centre decides the direction, sliding switches it, dead zone is neutral', () => {
    const r = new TouchRouter(0.1);
    r.down(1, 'steer', 0.2);
    expect([r.left, r.right]).toEqual([true, false]);
    r.move(1, 0.55); // inside the dead zone
    expect([r.left, r.right]).toEqual([false, false]);
    r.move(1, 0.9);
    expect([r.left, r.right]).toEqual([false, true]);
    r.up(1);
    expect([r.left, r.right]).toEqual([false, false]);
  });

  it('pointers are independent: releasing DRIFT keeps the steer finger, unknown ids are ignored', () => {
    const r = new TouchRouter();
    r.down(7, 'steer', 0.1);
    r.down(9, 'drift');
    expect(r.left && r.drift).toBe(true);
    r.up(9);
    expect(r.drift).toBe(false);
    expect(r.left).toBe(true);
    r.up(42);
    r.move(42, 0.9);
    expect(r.left).toBe(true);
    r.move(9, 0.9); // released pointer: no effect
    expect(r.right).toBe(false);
  });

  it('non-steer pointers stay held while sliding off; reset forgets everything', () => {
    const r = new TouchRouter();
    r.down(1, 'brake');
    r.move(1, 0.0);
    expect(r.brake).toBe(true);
    r.down(2, 'steer', 0.9);
    r.down(3, 'drift');
    expect(r.count).toBe(3);
    r.reset();
    expect(r.count).toBe(0);
    expect([r.left, r.right, r.drift, r.brake]).toEqual([false, false, false, false]);
  });
});

describe('Input touch + auto-accel (SPEC 3.8)', () => {
  it('left-hand steer + right-hand DRIFT hold, then DRIFT release while still steering', () => {
    const { inp } = setup();
    inp.touch.down(1, 'steer', 0.1);
    inp.touch.down(2, 'drift');
    run(inp, 0.4);
    expect(inp.drive.steer).toBe(-1);
    expect(inp.drive.drift).toBe(true);
    inp.touch.up(2);
    inp.sample(DT);
    expect(inp.drive.drift).toBe(false);
    expect(inp.drive.steer).toBe(-1);
  });

  it('auto-accel: full throttle with no key, brake cancels it, off again when disabled', () => {
    const { inp } = setup();
    run(inp, 0.3);
    expect(inp.drive.throttle).toBe(0);
    inp.autoAccel = true;
    run(inp, 0.3);
    expect(inp.drive.throttle).toBe(1);
    inp.touch.down(5, 'brake');
    run(inp, 0.3);
    expect(inp.drive.throttle).toBe(0);
    expect(inp.drive.brake).toBe(1);
    inp.touch.up(5);
    run(inp, 0.3);
    expect(inp.drive.throttle).toBe(1);
    expect(inp.drive.brake).toBe(0);
    inp.autoAccel = false;
    run(inp, 0.3);
    expect(inp.drive.throttle).toBe(0);
  });

  it('keyboard brake also cancels auto-accel', () => {
    const { t, inp } = setup();
    inp.autoAccel = true;
    key(t, 'keydown', 'KeyS');
    run(inp, 0.3);
    expect(inp.drive.throttle).toBe(0);
  });

  it('brake wins over a held throttle key too (W+S = AUTO+BRAKE, SPEC 3.1)', () => {
    const { t, inp } = setup();
    key(t, 'keydown', 'KeyW');
    run(inp, 0.3);
    expect(inp.drive.throttle).toBe(1);
    key(t, 'keydown', 'KeyS');
    run(inp, 0.3);
    expect(inp.drive.throttle).toBe(0);
    expect(inp.drive.brake).toBe(1);
    key(t, 'keyup', 'KeyS');
    run(inp, 0.3);
    expect(inp.drive.throttle).toBe(1);
  });

  it('blur and releaseTouch drop every held touch button', () => {
    const { t, inp } = setup();
    inp.touch.down(1, 'steer', 0.9);
    inp.touch.down(2, 'drift');
    t.dispatchEvent(new Event('blur'));
    inp.sample(DT);
    expect(inp.drive.drift).toBe(false);
    expect(inp.touch.right).toBe(false);
    inp.touch.down(3, 'brake');
    inp.releaseTouch();
    expect(inp.touch.brake).toBe(false);
  });
});
