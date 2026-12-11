// Audio logic without Web Audio (SPEC 7): gearbox model, voice limit, merge gate, ding pitch.
import { describe, expect, it } from 'vitest';
import { SfxGate, VoiceLimiter } from '../src/audio/AudioEngine';
import { engineModel } from '../src/audio/EngineSound';
import { bosoHornGap, bosoHornNotes, nearMissDingFreq } from '../src/audio/Sfx';
import { AUDIO, ENGINE, SFX, SFX_V11 } from '../src/config/audio';

describe('engineModel (virtual 6-speed)', () => {
  it('gear boundaries and rpm range inside each gear', () => {
    const s = ENGINE.SHIFT;
    for (let g = 1; g <= 6; g++) {
      const lo = engineModel(s[g - 1] + 1e-6, 1, false);
      const hi = engineModel(s[g] - 1e-6, 1, false);
      expect(lo.gear).toBe(g);
      expect(hi.gear).toBe(g);
      expect(lo.rpm).toBeCloseTo(ENGINE.RPM_LOW, 5);
      expect(hi.rpm).toBeCloseTo(ENGINE.RPM_LOW + ENGINE.RPM_SPAN, 5);
    }
    expect(engineModel(13, 1, false).gear).toBe(2);
    expect(engineModel(200, 1, false).gear).toBe(6);
    expect(engineModel(200, 1, false).rpm).toBe(1);
  });

  it('an upshift drops the rpm (shift feel); f0 = 40 + 150·rpm', () => {
    const a = engineModel(21.9, 1, false);
    const b = engineModel(22.1, 1, false);
    expect(b.gear).toBe(a.gear + 1);
    expect(b.rpm).toBeLessThan(a.rpm - 0.5);
    expect(a.f0).toBeCloseTo(ENGINE.F0_BASE + ENGINE.F0_RPM * a.rpm, 9);
  });

  it('READY revs follow the throttle', () => {
    expect(engineModel(0, 0, true).rpm).toBeCloseTo(0.3, 9);
    expect(engineModel(0, 1, true).rpm).toBeCloseTo(0.9, 9);
    expect(engineModel(0, 1, true).gear).toBe(0);
  });
});

describe('VoiceLimiter', () => {
  it('keeps at most MAX_VOICES, stopping the oldest', () => {
    const v = new VoiceLimiter();
    const stopped: number[] = [];
    for (let i = 0; i < AUDIO.MAX_VOICES + 3; i++) v.add({ end: 10, stop: () => stopped.push(i) }, 0);
    expect(v.voices.length).toBe(AUDIO.MAX_VOICES);
    expect(stopped).toEqual([0, 1, 2]);
  });

  it('finished voices are pruned without stopping; stopAll stops the rest', () => {
    const v = new VoiceLimiter(2);
    let stops = 0;
    v.add({ end: 1, stop: () => stops++ }, 0);
    v.add({ end: 5, stop: () => stops++ }, 0);
    v.add({ end: 5, stop: () => stops++ }, 2); // the first one ended at t=1
    expect(stops).toBe(0);
    expect(v.voices.length).toBe(2);
    v.stopAll();
    expect(stops).toBe(2);
    expect(v.voices.length).toBe(0);
  });
});

describe('SfxGate (0.08 s merge)', () => {
  it('same kind inside the window plays once, other kinds are independent', () => {
    const g = new SfxGate();
    expect(g.allow('contact', 1.0)).toBe(true);
    expect(g.allow('contact', 1.0 + AUDIO.MERGE_WINDOW * 0.5)).toBe(false);
    expect(g.allow('nearMiss', 1.01)).toBe(true);
    expect(g.allow('contact', 1.0 + AUDIO.MERGE_WINDOW + 1e-6)).toBe(true);
    g.reset();
    expect(g.allow('nearMiss', 1.02)).toBe(true);
  });
});

describe('near-miss ding', () => {
  it('rises a semitone per combo, capped at +7', () => {
    expect(nearMissDingFreq(1)).toBeCloseTo(SFX.NEAR_DING_F, 9);
    expect(nearMissDingFreq(2)).toBeCloseTo(SFX.NEAR_DING_F * Math.pow(2, 1 / 12), 9);
    expect(nearMissDingFreq(20)).toBeCloseTo(SFX.NEAR_DING_F * Math.pow(2, 7 / 12), 9);
  });
});

describe('bosozoku horn (v1.1)', () => {
  it('5 chromatic notes, up for even horns and down for odd', () => {
    const up = bosoHornNotes(0);
    const down = bosoHornNotes(1);
    expect(up).toHaveLength(5);
    expect(up[0]).toBeCloseTo(SFX_V11.BOSO_HORN_F, 9);
    for (let i = 1; i < 5; i++) expect(up[i] / up[i - 1]).toBeCloseTo(Math.pow(2, 1 / 12), 9);
    expect(down).toEqual([...up].reverse());
  });

  it('gap is 3–5 s and deterministic from the horn index', () => {
    const [a, b] = SFX_V11.BOSO_HORN_GAP;
    const gaps = Array.from({ length: 50 }, (_, n) => bosoHornGap(n));
    for (const g of gaps) {
      expect(g).toBeGreaterThanOrEqual(a);
      expect(g).toBeLessThan(b);
    }
    expect(gaps).toEqual(Array.from({ length: 50 }, (_, n) => bosoHornGap(n)));
    expect(new Set(gaps.map((g) => g.toFixed(3))).size).toBeGreaterThan(10);
  });
});
