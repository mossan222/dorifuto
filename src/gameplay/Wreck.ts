// After a crash (SPEC 11.1): the car slides on without input, slowing down exponentially and spinning
// with a decaying yaw rate. Deterministic fixed steps; walls / traffic push-out stay with the caller.
import { DAMAGE } from '../config/damage';
import type { CarState } from '../physics/CarPhysics';

export class Wreck {
  /** s since the crash. */
  time = 0;
  /** Spin direction (+1: heading increases). */
  side: -1 | 1 = 1;

  constructor(private cfg = DAMAGE) {}

  /** Start the slide (crash step): drift and input state are cleared, the velocity is kept. */
  begin(car: CarState, side: -1 | 1): void {
    this.time = 0;
    this.side = side;
    car.drifting = false;
    car.driftDir = 0;
    car.driftArm = 0;
    car.steer = 0;
    car.reverseEngaged = false;
  }

  /** One fixed step of the slide. */
  step(car: CarState, dt: number): void {
    const c = this.cfg;
    this.time += dt;
    const k = Math.exp(-dt / c.CRASH_SLIDE_TAU);
    car.vx *= k;
    car.vz *= k;
    if (Math.hypot(car.vx, car.vz) < c.CRASH_STOP_SPEED) car.vx = car.vz = 0;
    car.yawRate = this.side * c.CRASH_SPIN_RATE * Math.exp(-this.time / c.CRASH_SPIN_TAU);
    car.heading += car.yawRate * dt;
    const fx = Math.sin(car.heading);
    const fz = Math.cos(car.heading);
    car.slip = Math.atan2(car.vx * -fz + car.vz * fx, Math.max(Math.abs(car.vx * fx + car.vz * fz), 0.5));
    car.driftEnd = 'none';
    car.x += car.vx * dt;
    car.z += car.vz * dt;
  }

  reset(): void {
    this.time = 0;
    this.side = 1;
  }
}
