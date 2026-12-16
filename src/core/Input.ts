// Keyboard + touch input with analog smoothing (SPEC 3.1 / 3.8).
// v1.8 (docs/SPEC_REPLAY_AND_PHOTO.md 2.2): the ramps live in gameplay/DriveIntent (rampDrive), shared with
// the replay; every fixed step's intent byte is kept for the input tape.
import type { DriveInput } from '../physics/CarPhysics';
import { createDriveRamp, INPUT_RATES, intentOf, rampDrive, type DriveRamp, type InputRates } from '../gameplay/DriveIntent';
import { TouchRouter } from './TouchRouter';

export { INPUT_RATES, type InputRates };

const KEYS = {
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  drift: ['Space', 'ShiftLeft', 'ShiftRight'],
};

const PREVENT = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

export class Input {
  /** Analog values and the left / right roll-over memory (rampDrive). */
  readonly ramp: DriveRamp = createDriveRamp();
  readonly drive: DriveInput = this.ramp.drive;
  /** Intent byte of the last sample (the replay tape records it, gameplay/DriveIntent INTENT). */
  intent = 0;
  /** On-screen touch buttons (fed by ui/TouchControls, tracked per pointerId). */
  readonly touch = new TouchRouter();
  /**
   * Auto-accel (SPEC 3.8): throttle target 1 unless braking. The game turns it on in READY / PLAYING
   * with the touch UI active and the setting on.
   */
  autoAccel = false;
  private held = new Set<string>();
  private pressed = new Set<string>();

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

  /** Key currently held (replay / photo continuous controls). */
  isHeld(code: string): boolean {
    return this.held.has(code);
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
    const t = this.touch;
    this.intent = intentOf(
      this.any(KEYS.throttle) || this.autoAccel,
      this.any(KEYS.brake) || t.brake,
      this.any(KEYS.left) || t.left,
      this.any(KEYS.right) || t.right,
      this.any(KEYS.drift) || t.drift,
    );
    rampDrive(this.ramp, this.intent, dt, r);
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
