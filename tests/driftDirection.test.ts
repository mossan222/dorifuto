// Drift side = the side the player is pressing now (bug: a drift entered right after an S-curve flip
// sometimes locked the other way). Cause: the side came from the *smoothed* steer, which still sits on the
// side just left for up to ~0.13 s after a flip (keyboard roll-over, touch pad slide); with both keys held
// the steer target was 0, so the old side lingered while the drift buffer picked it.
import { describe, expect, it } from 'vitest';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import { Input } from '../src/core/Input';
import { createCarState, resetCarState, stepCar, type CarState, type DriveInput } from '../src/physics/CarPhysics';

function carAt(speed: number): CarState {
  const s = createCarState();
  resetCarState(s, 0, 0, 0, speed);
  return s;
}

const input = (o: Partial<DriveInput> = {}): DriveInput => ({ throttle: 0, brake: 0, steer: 0, drift: false, ...o });

function key(t: EventTarget, type: 'keydown' | 'keyup', code: string): void {
  t.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }));
}

/** Sample the input and step the car; returns every drift side seen while drifting. */
function drive(inp: Input, s: CarState, seconds: number, seen: number[] = []): number[] {
  for (let i = 0; i < Math.round(seconds / FIXED_DT); i++) {
    inp.sample(FIXED_DT);
    stepCar(s, inp.drive, FIXED_DT, TUNING);
    if (s.drifting) seen.push(s.driftDir);
  }
  return seen;
}

describe('drift side: physics (stepCar)', () => {
  it('smoothed steer still on the old side + raw input on the new side → never locks the old side', () => {
    const s = carAt(40);
    // flip left → right: the raw side is already +1, the smoothed steer is still -0.9 and ramps at 8/s
    let steer = -0.9;
    const seen: number[] = [];
    for (let i = 0; i < 60; i++) {
      stepCar(s, input({ drift: true, steer, steerDir: 1, throttle: 1 }), FIXED_DT, TUNING);
      if (s.drifting) seen.push(s.driftDir);
      steer = Math.min(1, steer + 8 * FIXED_DT);
    }
    expect(seen.length).toBeGreaterThan(0); // the drift still starts (buffer held while the steer crosses)
    expect(seen.every((d) => d === 1)).toBe(true);
  });

  it('a settled steer starts the drift on the press step, like before', () => {
    for (const dir of [1, -1] as const) {
      const s = carAt(40);
      stepCar(s, input({ drift: true, steer: dir, steerDir: dir }), FIXED_DT, TUNING);
      expect(s.drifting).toBe(true);
      expect(s.driftDir).toBe(dir);
    }
  });

  it('same start timing as without steerDir when steering from neutral (no lag case)', () => {
    const a = carAt(40);
    const b = carAt(40);
    let steer = 0;
    let ta = -1;
    let tb = -1;
    for (let i = 0; i < 40; i++) {
      steer = Math.min(1, steer + 4 * FIXED_DT);
      stepCar(a, input({ drift: true, steer, steerDir: 1 }), FIXED_DT, TUNING);
      stepCar(b, input({ drift: true, steer }), FIXED_DT, TUNING);
      if (a.drifting && ta < 0) ta = i;
      if (b.drifting && tb < 0) tb = i;
    }
    expect(ta).toBeGreaterThan(0);
    expect(ta).toBe(tb);
    expect(a.driftDir).toBe(1);
  });

  it('bots (no steerDir) keep the old rule: the smoothed steer picks the side', () => {
    const s = carAt(40);
    stepCar(s, input({ drift: true, steer: -0.9 }), FIXED_DT, TUNING);
    expect(s.driftDir).toBe(-1);
  });

  it('the press still expires when no side is pressed within the buffer (hop only)', () => {
    const s = carAt(40);
    for (let i = 0; i < 30; i++) stepCar(s, input({ drift: true, steer: 0, steerDir: 0 }), FIXED_DT, TUNING);
    for (let i = 0; i < 30; i++) stepCar(s, input({ drift: true, steer: 1, steerDir: 1 }), FIXED_DT, TUNING);
    expect(s.drifting).toBe(false);
  });
});

describe('drift side: input → physics (S-curve flip)', () => {
  it('keyboard roll-over: A held, D + Space pressed before A is released → right drift', () => {
    const t = new EventTarget();
    const inp = new Input(t);
    const s = carAt(40);
    key(t, 'keydown', 'KeyA');
    drive(inp, s, 0.4); // settled left (grip turn)
    expect(inp.drive.steer).toBe(-1);
    key(t, 'keydown', 'KeyD'); // A still held
    key(t, 'keydown', 'Space');
    const seen = drive(inp, s, 0.3);
    expect(inp.drive.steerDir).toBe(1);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((d) => d === 1)).toBe(true);
    // releasing D while A is still held hands the steer back to the left
    key(t, 'keyup', 'KeyD');
    inp.sample(FIXED_DT);
    expect(inp.drive.steerDir).toBe(-1);
  });

  it('keyboard: A released and D + Space pressed together → right drift', () => {
    const t = new EventTarget();
    const inp = new Input(t);
    const s = carAt(40);
    key(t, 'keydown', 'ArrowLeft');
    drive(inp, s, 0.4);
    key(t, 'keyup', 'ArrowLeft');
    key(t, 'keydown', 'ArrowRight');
    key(t, 'keydown', 'ShiftLeft');
    const seen = drive(inp, s, 0.3);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((d) => d === 1)).toBe(true);
  });

  it('touch: steer finger slides from the left half to the right half as DRIFT goes down → right drift', () => {
    const inp = new Input(new EventTarget());
    const s = carAt(40);
    inp.touch.down(1, 'steer', 0.1);
    drive(inp, s, 0.4);
    inp.touch.move(1, 0.9);
    inp.touch.down(2, 'drift');
    const seen = drive(inp, s, 0.3);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((d) => d === 1)).toBe(true);
  });

  it('touch: a second steer finger on the right side wins over the one still on the left', () => {
    const inp = new Input(new EventTarget());
    const s = carAt(40);
    inp.touch.down(1, 'steer', 0.1);
    drive(inp, s, 0.4);
    inp.touch.down(3, 'steer', 0.9);
    inp.touch.down(2, 'drift');
    const seen = drive(inp, s, 0.3);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((d) => d === 1)).toBe(true);
  });

  it('the mirrored flip (right → left) drifts left', () => {
    const t = new EventTarget();
    const inp = new Input(t);
    const s = carAt(40);
    key(t, 'keydown', 'KeyD');
    drive(inp, s, 0.4);
    key(t, 'keydown', 'KeyA');
    key(t, 'keydown', 'Space');
    const seen = drive(inp, s, 0.3);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((d) => d === -1)).toBe(true);
  });
});
