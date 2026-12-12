// SPEC 16.6 / 16.14: state frames — quantization round trip (cm, 1e-4 rad), flags and outcome, frame reuse.
import { describe, expect, it } from 'vitest';
import {
  createFrame,
  createFrameState,
  decodeFrame,
  encodeFrame,
  OUTCOME_CODES,
  type FrameState,
} from '../src/online/mp/StateCodec';

function state(p: Partial<FrameState>): FrameState {
  return Object.assign(createFrameState(), p);
}

describe('state codec', () => {
  it('round trip within the quantization step', () => {
    const rnd = (a: number, b: number) => a + (b - a) * Math.random();
    for (let i = 0; i < 200; i++) {
      const s = state({
        seq: i,
        t: rnd(0, 120),
        sU: rnd(0, 6000),
        d: rnd(-9, 9),
        h: rnd(0, 6),
        yaw: rnd(-Math.PI, Math.PI),
        vs: rnd(-5, 90),
        vd: rnd(-12, 12),
        vy: rnd(-20, 15),
      });
      const back = decodeFrame(JSON.parse(JSON.stringify(encodeFrame(s))))!;
      expect(back.seq).toBe(i);
      expect(Math.abs(back.t - s.t)).toBeLessThanOrEqual(0.0005 + 1e-9);
      expect(Math.abs(back.sU - s.sU)).toBeLessThanOrEqual(0.005 + 1e-9);
      expect(Math.abs(back.d - s.d)).toBeLessThanOrEqual(0.005 + 1e-9);
      expect(Math.abs(back.h - s.h)).toBeLessThanOrEqual(0.005 + 1e-9);
      expect(Math.abs(back.yaw - s.yaw)).toBeLessThanOrEqual(0.00005 + 1e-9);
      expect(Math.abs(back.vs - s.vs)).toBeLessThanOrEqual(0.005 + 1e-9);
      expect(Math.abs(back.vd - s.vd)).toBeLessThanOrEqual(0.005 + 1e-9);
      expect(Math.abs(back.vy - s.vy)).toBeLessThanOrEqual(0.005 + 1e-9);
    }
  });

  it('yaw is wrapped into (−π, π]', () => {
    const back = decodeFrame(encodeFrame(state({ yaw: 3 * Math.PI + 0.25 })))!;
    expect(back.yaw).toBeCloseTo(-Math.PI + 0.25, 4);
  });

  it('flags and every outcome survive', () => {
    for (let bits = 0; bits < 64; bits++) {
      const s = state({
        drifting: (bits & 1) !== 0,
        driftDir: bits & 2 ? 1 : -1,
        brake: (bits & 4) !== 0,
        boost: (bits & 8) !== 0,
        airborne: (bits & 16) !== 0,
        wrongWay: (bits & 32) !== 0,
        mtLevel: bits % 4,
      });
      const b = decodeFrame(encodeFrame(s))!;
      expect([b.drifting, b.driftDir, b.brake, b.boost, b.airborne, b.wrongWay, b.mtLevel]).toEqual([
        s.drifting,
        s.driftDir,
        s.brake,
        s.boost,
        s.airborne,
        s.wrongWay,
        s.mtLevel,
      ]);
    }
    OUTCOME_CODES.forEach((o, i) => {
      const f = encodeFrame(state({ outcome: o }));
      expect(f.o).toBe(i);
      expect(decodeFrame(f)!.outcome).toBe(o);
    });
  });

  it('hp only in survival; integers only on the wire; small JSON', () => {
    const f = encodeFrame(state({ hp: 2, sU: 1234.567, yaw: 1.2345678 }));
    expect(f.hp).toBe(2);
    for (const v of Object.values(f)) expect(Number.isInteger(v)).toBe(true);
    expect(JSON.stringify(f).length).toBeLessThan(110);
    expect(decodeFrame(f)!.hp).toBe(2);
    const g = encodeFrame(state({ hp: null }), f); // reuse drops the stale hp
    expect('hp' in g).toBe(false);
    expect(decodeFrame(g)!.hp).toBeNull();
  });

  it('the frame object is reused (no allocation per send)', () => {
    const out = createFrame();
    const a = encodeFrame(state({ seq: 1 }), out);
    const b = encodeFrame(state({ seq: 2 }), out);
    expect(a).toBe(out);
    expect(b).toBe(out);
    expect(out.q).toBe(2);
    const target = createFrameState();
    expect(decodeFrame(out, target)).toBe(target);
  });

  it('malformed frames are rejected', () => {
    expect(decodeFrame(null)).toBeNull();
    expect(decodeFrame('x')).toBeNull();
    const f = { ...encodeFrame(state({})) } as Record<string, unknown>;
    expect(decodeFrame({ ...f, s: 'a' })).toBeNull();
    expect(decodeFrame({ ...f, o: 9 })).toBeNull();
    const { t: _t, ...noT } = f;
    expect(decodeFrame(noT)).toBeNull();
  });
});
