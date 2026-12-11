// Keyboard input with analog smoothing (SPEC 3.1).
import type { DriveInput } from '../physics/CarPhysics';

export interface InputRates {
  throttleUp: number; // s for 0→1
  throttleDown: number;
  brakeUp: number;
  brakeDown: number;
  steerToward: number; // units/s
  steerReturn: number;
  steerReverse: number;
}

export const INPUT_RATES: InputRates = {
  throttleUp: 0.15,
  throttleDown: 0.08,
  brakeUp: 0.1,
  brakeDown: 0.05,
  steerToward: 4.0,
  steerReturn: 6.0,
  steerReverse: 8.0,
};

const KEYS = {
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  drift: ['Space', 'ShiftLeft', 'ShiftRight'],
};

const PREVENT = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

function ramp(v: number, target: number, upTime: number, downTime: number, dt: number): number {
  if (v < target) return Math.min(target, v + dt / upTime);
  if (v > target) return Math.max(target, v - dt / downTime);
  return v;
}

export class Input {
  readonly drive: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
  private held = new Set<string>();
  private pressed = new Set<string>();

  constructor(target: Window = window) {
    target.addEventListener('keydown', (e) => {
      if (PREVENT.has(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.held.add(e.code);
    });
    target.addEventListener('keyup', (e) => {
      this.held.delete(e.code);
    });
    target.addEventListener('blur', () => this.held.clear());
  }

  private any(codes: string[]): boolean {
    for (const c of codes) if (this.held.has(c)) return true;
    return false;
  }

  /** True once per key press (cleared by endFrame). */
  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }

  /** Any key pressed this frame. */
  anyPressed(): boolean {
    return this.pressed.size > 0;
  }

  /** Update analog values. Call once per fixed physics step. */
  sample(dt: number, r: InputRates = INPUT_RATES): void {
    const d = this.drive;
    d.throttle = ramp(d.throttle, this.any(KEYS.throttle) ? 1 : 0, r.throttleUp, r.throttleDown, dt);
    d.brake = ramp(d.brake, this.any(KEYS.brake) ? 1 : 0, r.brakeUp, r.brakeDown, dt);
    d.drift = this.any(KEYS.drift);

    const target = (this.any(KEYS.right) ? 1 : 0) - (this.any(KEYS.left) ? 1 : 0);
    let rate: number;
    if (target === 0) rate = r.steerReturn;
    else if (d.steer !== 0 && Math.sign(target) !== Math.sign(d.steer)) rate = r.steerReverse;
    else rate = r.steerToward;
    const step = rate * dt;
    if (d.steer < target) d.steer = Math.min(target, d.steer + step);
    else if (d.steer > target) d.steer = Math.max(target, d.steer - step);
  }

  /** Zero all analog values (retry). Keeps currently held keys. */
  resetAnalog(): void {
    this.drive.throttle = 0;
    this.drive.brake = 0;
    this.drive.steer = 0;
    this.drive.drift = false;
  }

  endFrame(): void {
    this.pressed.clear();
  }
}
