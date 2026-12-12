// SPEC 16.7 / 16.14: remote car interpolation — exact for a constant speed, smooth with ±40 ms jitter and
// two lost frames, extrapolation stops after MP_EXTRAP_MAX, snap on a large jump, the lap's L crossing.
import { describe, expect, it } from 'vitest';
import { MP } from '../src/config/mp';
import { createFrameState, decodeFrame, encodeFrame, type FrameState } from '../src/online/mp/StateCodec';
import { createRemotePose, hermite, RemoteInterpolator } from '../src/online/mp/RemoteInterpolator';

const SEND_DT = MP.MP_SEND_EVERY / 120;

function frame(seq: number, t: number, p: Partial<FrameState>): FrameState {
  return Object.assign(createFrameState(), { seq, t }, p);
}

/** Through the wire format (quantized). */
const wire = (f: FrameState) => decodeFrame(JSON.parse(JSON.stringify(encodeFrame(f))))!;

/** Deterministic PRNG. */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('remote interpolation', () => {
  it('hermite end points and tangents', () => {
    expect(hermite(1, 5, 3, 7, 0.5, 0)).toBe(1);
    expect(hermite(1, 5, 3, 7, 0.5, 1)).toBe(3);
  });

  it('constant speed: interpolation is exact (s, d, h in the air)', () => {
    const it = new RemoteInterpolator();
    const v = 41.3;
    const vd = -0.8;
    for (let k = 0; k < 6; k++) {
      const t = k * SEND_DT;
      it.push(frame(k, t, { sU: 200 + v * t, vs: v, d: 1 + vd * t, vd, airborne: true, h: 1 + 2 * t, vy: 2 }), t + 0.08);
    }
    const out = createRemotePose();
    for (const tr of [0.01, 0.05, 0.123, 0.2, 0.31]) {
      it.sample(tr, 0.4, out);
      expect(out.visible).toBe(true);
      expect(out.extrapolating).toBe(false);
      expect(out.sU).toBeCloseTo(200 + v * tr, 9);
      expect(out.d).toBeCloseTo(1 + vd * tr, 9);
      expect(out.h).toBeCloseTo(1 + 2 * tr, 9);
    }
  });

  it('yaw takes the short way across ±π; flags come from the earlier frame', () => {
    const it = new RemoteInterpolator();
    it.push(frame(0, 0, { yaw: Math.PI - 0.1, drifting: true, mtLevel: 2 }), 0);
    it.push(frame(1, SEND_DT, { yaw: -Math.PI + 0.1, drifting: false }), 0);
    const p = it.sample(SEND_DT / 2, 0);
    expect(Math.abs(Math.abs(p.yaw) - Math.PI)).toBeLessThan(1e-9);
    expect(p.drifting).toBe(true);
    expect(p.mtLevel).toBe(2);
  });

  it('jitter ±40 ms and two lost frames: close to the truth and no pop', () => {
    // a car speeding up / slowing down and weaving
    const sAt = (t: number) => 100 + 40 * t - 2.5 * Math.cos(2 * t);
    const vAt = (t: number) => 40 + 5 * Math.sin(2 * t);
    const dAt = (t: number) => 2 * Math.sin(0.8 * t);
    const vdAt = (t: number) => 1.6 * Math.cos(0.8 * t);
    const rand = lcg(7);
    const sent: Array<{ f: FrameState; recv: number }> = [];
    for (let k = 0; k * SEND_DT < 6; k++) {
      if (k === 30 || k === 31) continue; // two lost in a row
      const t = k * SEND_DT;
      const f = wire(frame(k, t, { sU: sAt(t), vs: vAt(t), d: dAt(t), vd: vdAt(t) }));
      sent.push({ f, recv: t + MP.MOCK_LATENCY / 1000 + ((rand() * 2 - 1) * MP.MOCK_JITTER) / 1000 });
    }
    sent.sort((a, b) => a.recv - b.recv); // jitter reorders deliveries: old sequence numbers get dropped
    const it = new RemoteInterpolator();
    const out = createRemotePose();
    const dt = 1 / 60;
    let j = 0;
    let prevS = Number.NaN;
    let prevV = Number.NaN;
    let maxErr = 0;
    let maxStepErr = 0;
    let maxAcc = 0;
    for (let now = 0.5; now < 5.5; now += dt) {
      while (j < sent.length && sent[j].recv <= now) it.push(sent[j++].f, now);
      const tr = now - MP.MP_INTERP_DELAY;
      it.sample(tr, now, out);
      expect(out.visible).toBe(true);
      expect(out.waiting).toBe(false);
      maxErr = Math.max(maxErr, Math.abs(out.sU - sAt(tr)), Math.abs(out.d - dAt(tr)));
      if (!Number.isNaN(prevS)) {
        const v = (out.sU - prevS) / dt;
        maxStepErr = Math.max(maxStepErr, Math.abs(out.sU - prevS - (sAt(tr) - sAt(tr - dt))));
        if (!Number.isNaN(prevV)) maxAcc = Math.max(maxAcc, Math.abs(v - prevV) / dt);
        prevV = v;
      }
      prevS = out.sU;
    }
    expect(maxErr).toBeLessThan(0.1); // m from the true path
    expect(maxStepErr).toBeLessThan(0.02); // m per frame: no visible pop
    expect(maxAcc).toBeLessThan(60); // m/s² of apparent acceleration (true max 10)
  });

  it('extrapolates at most MP_EXTRAP_MAX, then waits (⏳); stale → hidden', () => {
    const it = new RemoteInterpolator();
    it.push(frame(0, 0, { sU: 0, vs: 30 }), 0);
    it.push(frame(1, SEND_DT, { sU: 30 * SEND_DT, vs: 30 }), SEND_DT);
    const last = SEND_DT;
    let p = it.sample(last + 0.1, last + 0.1);
    expect(p.extrapolating).toBe(true);
    expect(p.waiting).toBe(false);
    expect(p.sU).toBeCloseTo(30 * (last + 0.1), 6);
    p = it.sample(last + 1, last + 1);
    expect(p.waiting).toBe(true);
    expect(p.sU).toBeCloseTo(30 * (last + MP.MP_EXTRAP_MAX), 6);
    expect(p.visible).toBe(true);
    p = it.sample(last + MP.MP_STALE_HIDE + 0.1, last + MP.MP_STALE_HIDE + 0.1);
    expect(p.visible).toBe(false);
  });

  it('a finished car is not extrapolated', () => {
    const it = new RemoteInterpolator();
    it.push(frame(0, 10, { sU: 500, vs: 20, outcome: 'crash' }), 10);
    const p = it.sample(10.4, 10.4);
    expect(p.sU).toBe(500);
    expect(p.waiting).toBe(false);
    expect(p.outcome).toBe('crash');
  });

  it('old sequence numbers are dropped', () => {
    const it = new RemoteInterpolator();
    expect(it.push(frame(5, 1, { sU: 10 }), 1)).toBe(true);
    expect(it.push(frame(4, 0.9, { sU: 9 }), 1)).toBe(false);
    expect(it.push(frame(5, 1, { sU: 10 }), 1)).toBe(false);
    expect(it.frames.length).toBe(1);
    expect(it.dropped).toBe(2);
  });

  it('buffer keeps the newest MP_BUFFER frames', () => {
    const it = new RemoteInterpolator();
    for (let k = 0; k < 20; k++) it.push(frame(k, k * SEND_DT, { sU: k }), k * SEND_DT);
    expect(it.frames.length).toBe(MP.MP_BUFFER);
    expect(it.frames[0].seq).toBe(20 - MP.MP_BUFFER);
  });

  it('snaps instead of interpolating when a frame is > MP_SNAP_DIST away', () => {
    const it = new RemoteInterpolator();
    it.push(frame(0, 0, { sU: 100, vs: 20 }), 0);
    it.push(frame(1, SEND_DT, { sU: 100 + 20 * SEND_DT, vs: 20 }), SEND_DT);
    it.sample(0.05, 0.1);
    it.push(frame(2, 2 * SEND_DT, { sU: 400, vs: 20 }), 0.2); // e.g. after a long stall
    expect(it.snaps).toBe(1);
    expect(it.frames.length).toBe(1);
    const p = it.sample(2 * SEND_DT, 0.2);
    expect(p.sU).toBeCloseTo(400, 9);
  });

  it('lap courses: sU is unwrapped, so crossing s = L interpolates straight on', () => {
    const L = 1862.76;
    const it = new RemoteInterpolator();
    const v = 45;
    for (let k = 0; k < 4; k++) {
      const t = 40 + k * SEND_DT;
      it.push(frame(k, t, { sU: L - 4 + v * k * SEND_DT, vs: v }), t);
    }
    let prev = -Infinity;
    for (let tr = 40; tr < 40 + 3 * SEND_DT; tr += 0.01) {
      const p = it.sample(tr, 40.3);
      expect(p.sU).toBeGreaterThan(prev);
      if (prev > -Infinity) expect(p.sU - prev).toBeLessThan(v * 0.011);
      prev = p.sU;
    }
    expect(prev).toBeGreaterThan(L);
  });
});
