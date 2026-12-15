// First-person cockpit math (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.3–2.6): gaze follow clamp / rate limit,
// horizon stabilisation, head spring bounds, and the screen layout on phones in landscape and desktops.
import { describe, expect, it } from 'vitest';
import {
  cockpitGaze,
  cockpitLayout,
  cockpitPitch,
  cockpitRoll,
  cockpitStyle,
  createGazeState,
  gazeTarget,
  HeadSpring,
  interiorTopDeg,
  screenFromTop,
  type GazeInput,
} from '../src/camera/cockpitLook';
import { COCKPIT } from '../src/config/cockpit';
import { DEG } from '../src/physics/math2d';

const G = COCKPIT.gaze;
const DT = 1 / 60;

/** Car heading 0 (+Z), travelling `slipDeg` to the left of the nose at `speed`. */
function input(speed: number, slipDeg: number, over: Partial<GazeInput> = {}): GazeInput {
  const a = slipDeg * DEG;
  return { heading: 0, vx: Math.sin(a) * speed, vz: Math.cos(a) * speed, steer: 0, gripBlend: 1, reverse: false, roadPsi: null, ...over };
}

function settle(inp: GazeInput, seconds = 3, start = 0) {
  const g = createGazeState();
  g.delta = start;
  for (let t = 0; t < seconds; t += DT) cockpitGaze(inp, g, DT);
  return g;
}

describe('cockpit gaze follow (2.5)', () => {
  it('grip straight ahead → 0; a 40° slide at speed looks ~0.6 × 40° toward the travel direction', () => {
    expect(settle(input(30, 0)).delta).toBeCloseTo(0, 6);
    const left = settle(input(30, 40, { gripBlend: 0 })).delta / DEG;
    expect(left).toBeGreaterThan(0.6 * 40 - 1);
    expect(left).toBeLessThan(0.6 * 40 + 1);
    const right = settle(input(30, -40, { gripBlend: 0 })).delta / DEG;
    expect(right).toBeCloseTo(-left, 6);
  });

  it('never exceeds ±38° whatever the inputs (slide + steer + road all one way)', () => {
    for (const s of [1, -1]) {
      const inp = input(40, 60 * s, { steer: -s, roadPsi: 40 * s * DEG, gripBlend: 0 });
      expect(Math.abs(gazeTarget(inp))).toBeLessThanOrEqual(G.MAX * DEG + 1e-12);
      const g = createGazeState();
      for (let i = 0; i < 600; i++) {
        cockpitGaze(inp, g, DT);
        expect(Math.abs(g.delta)).toBeLessThanOrEqual(G.MAX * DEG + 1e-12);
      }
      expect(Math.abs(g.delta)).toBeCloseTo(G.MAX * DEG, 6);
    }
  });

  it('turns at most 150°/s per frame — also on long frames and when the target flips side', () => {
    const g = createGazeState();
    const a = input(40, 60, { steer: -1, roadPsi: 40 * DEG, gripBlend: 1 });
    const b = input(40, -60, { steer: 1, roadPsi: -40 * DEG, gripBlend: 1 });
    let prev = g.delta;
    for (let i = 0; i < 400; i++) {
      const dt = i % 7 === 0 ? 0.1 : DT; // spikes up to MAX_FRAME_DT
      cockpitGaze(i % 80 < 40 ? a : b, g, dt);
      expect(Math.abs(g.delta - prev)).toBeLessThanOrEqual(G.MAX_RATE * DEG * dt + 1e-9);
      expect(Math.abs(g.rate)).toBeLessThanOrEqual(G.MAX_RATE * DEG + 1e-9);
      prev = g.delta;
    }
  });

  it('returns forward below 2 m/s, when reversing and in a spin (|β| > 130°)', () => {
    const start = 30 * DEG;
    for (const inp of [input(2, 40), input(20, 40, { reverse: true }), input(20, 150)]) {
      expect(gazeTarget(inp)).toBeCloseTo(0, 9);
      expect(Math.abs(settle(inp, 3, start).delta)).toBeLessThan(0.1 * DEG);
    }
  });

  it('steer look-ahead: full right steer at a standstill looks right by K_STEER × 32°', () => {
    expect(gazeTarget(input(0, 0, { steer: 1 })) / DEG).toBeCloseTo(-G.K_STEER * 32, 6);
  });
});

describe('cockpit attitude (2.4)', () => {
  it('roll keeps ~1/3 of the tilt: bank 10° → 3.5°, body roll 0.1 rad → 0.03 rad', () => {
    expect(cockpitRoll(10 * DEG, 0) / DEG).toBeCloseTo(3.5, 9);
    expect(cockpitRoll(0, 0.1)).toBeCloseTo(0.03, 9);
  });

  it('pitch: road grade followed fully, body / jump pitch reduced, layout pitch looks down', () => {
    expect(cockpitPitch(-0.05, 0, 0, 0)).toBeCloseTo(-0.05, 12);
    expect(cockpitPitch(0, 0.05, 0, 0)).toBeCloseTo(0.02, 12);
    expect(cockpitPitch(0, 0, 0.2, 0)).toBeCloseTo(0.1, 12);
    expect(cockpitPitch(0, 0, 0, -2)).toBeCloseTo(2 * DEG, 12); // + rotation.x = nose down
  });
});

describe('cockpit head spring (2.6)', () => {
  it('max land + contact + boost at once stays within 8 cm and settles below 1 mm within 1 s', () => {
    const h = new HeadSpring();
    h.land(1);
    h.contact(1);
    h.boost('gate');
    let max = 0;
    for (let t = 0; t < 1; t += DT) {
      h.update(DT, 0, 0);
      max = Math.max(max, Math.hypot(h.offset.x, h.offset.y, h.offset.z));
    }
    expect(max).toBeGreaterThan(0.02);
    expect(max).toBeLessThanOrEqual(COCKPIT.head.MAX + 1e-12);
    expect(Math.hypot(h.offset.x, h.offset.y, h.offset.z)).toBeLessThan(0.001);
  });

  it('repeated hits never push it past the clamp; hard braking leans the head forward', () => {
    const h = new HeadSpring();
    for (let i = 0; i < 120; i++) {
      if (i % 5 === 0) {
        h.land(1);
        h.contact(1);
        h.boost('boso');
      }
      h.update(DT, 0, 0);
      expect(Math.hypot(h.offset.x, h.offset.y, h.offset.z)).toBeLessThanOrEqual(COCKPIT.head.MAX + 1e-12);
    }
    const b = new HeadSpring();
    let v = 40;
    for (let i = 0; i < 60; i++) {
      v -= 10 * DT;
      b.update(DT, 0, v);
    }
    expect(b.offset.z).toBeGreaterThan(0.02);
    expect(b.offset.z).toBeLessThanOrEqual(COCKPIT.head.LONG_MAX + 1e-12);
  });
});

describe('cockpit screen layout (2.3)', () => {
  const screens: [number, number][] = [
    [640, 360],
    [667, 375],
    [800, 360],
    [844, 390],
    [932, 430],
    [1280, 720],
    [1920, 1080],
    [1024, 768],
  ];
  for (const id of ['sport', 'hearse', 'panda'] as const) {
    it(`${id}: interior ≤ 15–21 % on phones (360–430 px), ≤ 32 % elsewhere; horizon 44–50 %; vFOV 50–66°`, () => {
      const st = cockpitStyle(id);
      for (const [w, h] of screens) {
        const l = cockpitLayout(st, w / h, h);
        const tag = `${id} ${w}×${h}`;
        expect(l.vFov, tag).toBeGreaterThanOrEqual(50);
        expect(l.vFov, tag).toBeLessThanOrEqual(66);
        expect(l.horizon, tag).toBeGreaterThanOrEqual(0.44 - 1e-9);
        expect(l.horizon, tag).toBeLessThanOrEqual(0.5);
        if (h <= 430) {
          expect(l.compact, tag).toBe(true);
          expect(l.share, tag).toBeGreaterThanOrEqual(0.15);
          expect(l.share, tag).toBeLessThanOrEqual(0.21);
        } else expect(l.share, tag).toBeLessThanOrEqual(0.32);
        // the road between the horizon and the interior top keeps a good part of the screen
        expect(1 - l.share - l.horizon, tag).toBeGreaterThanOrEqual(0.25);
        // share agrees with the projection of the interior top
        expect(l.share).toBeCloseTo(1 - screenFromTop(interiorTopDeg(st, l.compact), l.pitchDeg, l.vFov), 9);
      }
    });
  }
});
