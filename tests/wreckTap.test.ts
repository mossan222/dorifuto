// Tap-to-retry while WRECKED (SPEC 3.8 / 11.6, TASKS 5-3): a finger held from the run does not retry,
// a new tap after the guard does (on release).
import { describe, expect, it } from 'vitest';
import { TOUCH } from '../src/config/touch';
import { WreckTap } from '../src/core/TouchRouter';

describe('WreckTap', () => {
  it('a pointer pressed before arming (held DRIFT) does not retry when released', () => {
    const w = new WreckTap();
    w.arm(10);
    expect(w.up(1)).toBe(false);
  });

  it('presses inside WRECK_TAP_GUARD are ignored, later ones retry on release', () => {
    const w = new WreckTap();
    w.arm(10);
    w.down(2, 10 + TOUCH.WRECK_TAP_GUARD * 0.5);
    expect(w.up(2)).toBe(false);
    w.down(3, 10 + TOUCH.WRECK_TAP_GUARD + 0.01);
    expect(w.up(3)).toBe(true);
    expect(w.up(3)).toBe(false);
  });

  it('nothing happens while disarmed, and disarming forgets pending presses', () => {
    const w = new WreckTap();
    w.down(1, 100);
    expect(w.up(1)).toBe(false);
    w.arm(0);
    w.down(4, 1);
    w.disarm();
    expect(w.up(4)).toBe(false);
  });
});
