// Keyboard + touch input with analog smoothing (SPEC 3.1 / 3.8).
import type { DriveInput } from '../physics/CarPhysics';
import { TouchRouter } from './TouchRouter';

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
  readonly drive: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false, steerDir: 0 };
  /** On-screen touch buttons (fed by ui/TouchControls, tracked per pointerId). */
  readonly touch = new TouchRouter();
  /**
   * Auto-accel (SPEC 3.8): throttle target 1 unless braking. The game turns it on in READY / PLAYING
   * with the touch UI active and the setting on.
   */
  autoAccel = false;
  private held = new Set<string>();
  private pressed = new Set<string>();
  /** Left / right held at the last sample, and the side pressed last (left + right priority). */
  private leftWas = false;
  private rightWas = false;
  private lastSide: -1 | 0 | 1 = 0;

  constructor(target: EventTarget = window) {
    target.addEventListener('keydown', (ev) => {
      const e = ev as KeyboardEvent;
      if (PREVENT.has(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.held.add(e.code);
    });
    target.addEventListener('keyup', (ev) => {
      this.held.delete((ev as KeyboardEvent).code);
    });
    target.addEventListener('blur', () => {
      this.held.clear();
      this.touch.reset();
    });
  }

  private any(codes: string[]): boolean {
    for (const c of codes) if (this.held.has(c)) return true;
    return false;
  }

  /** True once per key press (cleared by endFrame). */
  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }

  /** One-shot press from an on-screen button (↺ → 'KeyR', result NEXT → 'Enter'). */
  pressVirtual(code: string): void {
    this.pressed.add(code);
  }

  /** Release every touch button (pointercancel / blur / retry / state change). */
  releaseTouch(): void {
    this.touch.reset();
  }

  /** Any key pressed this frame. */
  anyPressed(): boolean {
    return this.pressed.size > 0;
  }

  /** Any key pressed this frame other than `codes`. */
  anyPressedExcept(...codes: string[]): boolean {
    for (const c of this.pressed) if (!codes.includes(c)) return true;
    return false;
  }

  /** Update analog values. Call once per fixed physics step. */
  sample(dt: number, r: InputRates = INPUT_RATES): void {
    const d = this.drive;
    const t = this.touch;
    const braking = this.any(KEYS.brake) || t.brake;
    // brake wins over every throttle source (key or auto-accel), so W+S and AUTO+BRAKE behave alike
    const accel = (this.any(KEYS.throttle) || this.autoAccel) && !braking;
    d.throttle = ramp(d.throttle, accel ? 1 : 0, r.throttleUp, r.throttleDown, dt);
    d.brake = ramp(d.brake, braking ? 1 : 0, r.brakeUp, r.brakeDown, dt);
    d.drift = this.any(KEYS.drift) || t.drift;

    // left + right together (keyboard roll-over in an S-curve, two fingers on the pad): the side pressed
    // last wins, so the steer heads where the player is going instead of parking at 0
    const left = this.any(KEYS.left) || t.left;
    const right = this.any(KEYS.right) || t.right;
    if (left && !this.leftWas) this.lastSide = -1;
    if (right && !this.rightWas) this.lastSide = 1;
    this.leftWas = left;
    this.rightWas = right;
    const target: -1 | 0 | 1 = left && right ? this.lastSide : right ? 1 : left ? -1 : 0;
    d.steerDir = target;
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
    this.drive.steerDir = 0;
    this.drive.drift = false;
  }

  endFrame(): void {
    this.pressed.clear();
  }

  /** Drop this frame's key presses (a modal menu consumed them). */
  clearPressed(): void {
    this.pressed.clear();
  }
}
