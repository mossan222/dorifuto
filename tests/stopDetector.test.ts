import { describe, expect, it } from 'vitest';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import { checkStop, snapStop } from '../src/gameplay/StopDetector';
import { createCarState, resetCarState, stepCar, type DriveInput } from '../src/physics/CarPhysics';

const inp = (o: Partial<DriveInput> = {}): DriveInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, ...o });

describe('StopDetector', () => {
  it('does not commit while moving', () => {
    const s = createCarState();
    resetCarState(s, 0, 0, 0, 1);
    expect(checkStop(s, inp(), 1)).toBe('none');
  });

  it('does not commit while throttle is held', () => {
    const s = createCarState();
    expect(checkStop(s, inp({ throttle: 0.2 }), 1)).toBe('none');
  });

  it('does not commit while reversing', () => {
    const s = createCarState();
    s.reverseEngaged = true;
    expect(checkStop(s, inp({ brake: 1 }), 1)).toBe('none');
  });

  it('stopped outside the spot → outside', () => {
    const s = createCarState();
    expect(checkStop(s, inp(), 0.3)).toBe('outside');
  });

  it('commits on the very step the car stops under braking', () => {
    const s = createCarState();
    resetCarState(s, 0, 0, 0, 8);
    let result = 'none';
    let steps = 0;
    while (result === 'none' && steps < 600) {
      stepCar(s, inp({ brake: 1 }), FIXED_DT, TUNING);
      result = checkStop(s, inp({ brake: 1 }), 1);
      steps++;
    }
    expect(result).toBe('committed');
    // reverse must not have engaged before the stop was detected
    expect(s.reverseEngaged).toBe(false);
    snapStop(s);
    expect(s.vx).toBe(0);
    expect(s.vz).toBe(0);
    expect(s.yawRate).toBe(0);
  });
});
