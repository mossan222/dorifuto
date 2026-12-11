// Ghost (SPEC 5.5, TASKS 4-1): encode / decode round trip, interpolation (shortest angle) and timeAt on
// monotone-ised sU.
import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/config/tuning';
import {
  base64ToBytes,
  bytesToBase64,
  createGhostSample,
  GhostPlayer,
  GhostRecorder,
  ghostFlags,
  ghostMtLevel,
  GHOST_FLAG,
} from '../src/gameplay/Ghost';

const META = { courseId: 'bayside', courseVersion: 2 };

/** Record `steps` fixed steps of a car driving +Z at v m/s, heading oscillating across ±π. */
function record(steps: number, v = 40, headingAt = (_t: number) => 0) {
  const rec = new GhostRecorder(8); // small capacity: exercises growth
  const p = createGhostSample();
  for (let k = 0; k <= steps; k++) {
    const t = k * FIXED_DT;
    p.x = Math.sin(t);
    p.y = 14 + t * 0.1;
    p.z = v * t;
    p.heading = headingAt(t);
    p.sU = 30 + v * t;
    p.flags = ghostFlags(k % 2 === 0, k % 3 === 0, k % 4, k % 5 === 0);
    rec.step(p);
  }
  return rec;
}

describe('ghost flags', () => {
  it('pack / unpack', () => {
    const f = ghostFlags(true, false, 3, true, true);
    expect(f & GHOST_FLAG.DRIFT).toBeTruthy();
    expect(f & GHOST_FLAG.BRAKE).toBe(0);
    expect(ghostMtLevel(f)).toBe(3);
    expect(f & GHOST_FLAG.BOOST).toBeTruthy();
    expect(f & GHOST_FLAG.AIR).toBeTruthy();
    expect(ghostFlags(false, false, 0, false)).toBe(0);
  });
});

describe('base64', () => {
  it('round-trips every length mod 3 and rejects garbage', () => {
    for (const n of [0, 1, 2, 3, 4, 5, 100]) {
      const b = new Uint8Array(n).map((_, i) => (i * 37 + 11) & 255);
      expect(Array.from(base64ToBytes(bytesToBase64(b))!)).toEqual(Array.from(b));
    }
    expect(bytesToBase64(new TextEncoder().encode('Man'))).toBe('TWFu');
    expect(base64ToBytes('abc')).toBeNull();
    expect(base64ToBytes('a=bc')).toBeNull();
    expect(base64ToBytes('ab!c')).toBeNull();
  });
});

describe('GhostRecorder → GhostPlayer (TASKS 4-1)', () => {
  it('samples every 4th fixed step (30 Hz) and the encode / decode round trip is exact in Float32', () => {
    const rec = record(1200); // 10 s
    expect(rec.sampleRate).toBe(30);
    expect(rec.count).toBe(301);
    const b64 = rec.encode(META);
    const g = GhostPlayer.decode(b64, META)!;
    expect(g).not.toBeNull();
    expect(g.count).toBe(301);
    expect(g.sampleRate).toBe(30);
    expect(g.duration).toBeCloseTo(10, 9);
    expect(g.meta).toEqual(META);
    // sample k is the state at step 4k (t = k/30)
    const t = 4 * 37 * FIXED_DT;
    expect(g.z[37]).toBe(Math.fround(40 * t));
    expect(g.sU[37]).toBe(Math.fround(30 + 40 * t));
    expect(g.flags[37]).toBe(ghostFlags((4 * 37) % 2 === 0, (4 * 37) % 3 === 0, (4 * 37) % 4, (4 * 37) % 5 === 0));
    // re-encoding the decoded data gives the same bytes
    const again = new GhostRecorder();
    const s = createGhostSample();
    for (let k = 0; k < g.count; k++) {
      s.x = g.x[k];
      s.y = g.y[k];
      s.z = g.z[k];
      s.heading = g.heading[k];
      s.sU = g.sU[k];
      s.flags = g.flags[k];
      for (let j = 0; j < 4; j++) again.step(s);
    }
    expect(again.encode(META)).toBe(b64);
    // ≈ 21 bytes per sample (SPEC 5.5: 50 s ≈ 31.5 KB)
    expect(base64ToBytes(b64)!.length).toBe(16 + 8 + 301 * 21);
  });

  it('decode rejects broken data and another course / version', () => {
    const b64 = record(400).encode(META);
    expect(GhostPlayer.decode(b64, { courseId: 'midtown', courseVersion: 2 })).toBeNull();
    expect(GhostPlayer.decode(b64, { courseId: 'bayside', courseVersion: 3 })).toBeNull();
    expect(GhostPlayer.decode(b64)).not.toBeNull();
    expect(GhostPlayer.decode('')).toBeNull();
    expect(GhostPlayer.decode('not base64 at all')).toBeNull();
    expect(GhostPlayer.decode(b64.slice(0, -8))).toBeNull(); // truncated
    expect(GhostPlayer.decode(bytesToBase64(new TextEncoder().encode('XXXX0000000000000000')))).toBeNull();
  });

  it('finish() adds the final pose unless that step was just stored', () => {
    const p = createGhostSample();
    const a = new GhostRecorder();
    for (let k = 0; k < 6; k++) a.step(p); // steps 0..5 → stored 0, 4
    a.finish(p);
    expect(a.count).toBe(3);
    a.step(p);
    a.finish(p);
    expect(a.count).toBe(3); // closed
    const b = new GhostRecorder();
    for (let k = 0; k < 5; k++) b.step(p); // stored 0, 4 (the last step)
    b.finish(p);
    expect(b.count).toBe(2);
    b.clear();
    expect(b.count).toBe(0);
  });

  it('sampleAt interpolates linearly, θ along the shortest arc, clamped to the recording', () => {
    // heading jumps from +179° to −179° between samples: must pass through ±180°, not 0°
    const deg = Math.PI / 180;
    const rec = record(800, 40, (t) => (t < 0.5 ? 179 * deg : -179 * deg));
    const g = GhostPlayer.decode(rec.encode(META))!;
    const s = createGhostSample();
    const k = 14; // sample 14 is the last at +179° (sample 15 = t 0.5 is −179°)
    g.sampleAt((k + 0.5) / 30, s);
    expect(Math.abs(Math.abs(s.heading) - Math.PI)).toBeLessThan(1e-5);
    expect(s.z).toBeCloseTo((g.z[k] + g.z[k + 1]) / 2, 4);
    g.sampleAt(-1, s);
    expect(s.z).toBe(g.z[0]);
    g.sampleAt(1e6, s);
    expect(s.z).toBe(g.z[g.count - 1]);
    expect(s.sU).toBe(g.sU[g.count - 1]);
  });

  it('timeAt(sU) inverts a monotone recording and uses the first arrival when the ghost went backwards', () => {
    const g = GhostPlayer.decode(record(1200).encode(META))!; // sU = 30 + 40 t
    for (const t of [0.1, 1, 2.345, 7.5, 9.9]) expect(g.timeAt(30 + 40 * t)).toBeCloseTo(t, 4);
    expect(g.timeAt(0)).toBe(0);
    expect(g.timeAt(1e6)).toBeCloseTo(g.duration, 9);

    // forward to 100, back to 80, forward again: sU 90 was first reached on the way out
    const rec = new GhostRecorder(16, 1);
    const p = createGhostSample();
    const path = [0, 50, 100, 80, 60, 80, 100, 120, 150];
    for (const s of path) {
      p.sU = s;
      rec.step(p);
    }
    const r = GhostPlayer.decode(rec.encode(META))!;
    const rate = r.sampleRate;
    expect(r.timeAt(90)).toBeCloseTo(1.8 / rate, 5);
    expect(r.timeAt(110)).toBeCloseTo(6.5 / rate, 5); // after the plateau (100 → 120)
    expect(r.timeAt(100)).toBeCloseTo(2 / rate, 5);
  });
});

describe('ghost of a real run (TASKS 4-2 logic)', () => {
  it('a recorded bot lap of midtown: timeAt(line) matches the timed splits within one sample', async () => {
    const { getCourseById } = await import('../src/courses');
    const { RaceSim } = await import('../src/gameplay/RaceSim');
    const { autopilot } = await import('../src/gameplay/Autopilot');
    const course = getCourseById('midtown')!;
    const sim = new RaceSim(course, undefined, { traffic: false });
    const rec = new GhostRecorder();
    const s = createGhostSample();
    const capture = () => {
      const f = sim.tracker.frame;
      s.x = sim.car.x;
      s.z = sim.car.z;
      s.y = f.y - sim.tracker.d * Math.sin(f.bank);
      s.heading = sim.car.heading;
      s.sU = sim.tracker.sU;
      s.flags = ghostFlags(sim.car.drifting, false, sim.miniTurbo.level, sim.boost.active);
      return s;
    };
    rec.step(capture());
    const inp = { throttle: 0, brake: 0, steer: 0, drift: false };
    while (!sim.timing.finished) {
      autopilot(sim.car, sim.tracker.frame, sim.track, null, inp, undefined, undefined, undefined, sim.tracker.sU);
      sim.step(inp, FIXED_DT, true);
      rec.step(capture());
    }
    rec.finish(capture());
    const g = GhostPlayer.decode(rec.encode({ courseId: 'midtown', courseVersion: course.version }), {
      courseId: 'midtown',
      courseVersion: course.version,
    })!;
    const lines = sim.timing.lines;
    lines.forEach((line, i) => expect(Math.abs(g.timeAt(line) - sim.timing.splits[i])).toBeLessThan(1 / 30));
    // the ghost reaches the goal line; the lap is ≈ 54 s → ≈ 1,600 samples ≈ 34 KB
    expect(g.sU[g.count - 1]).toBeGreaterThanOrEqual(sim.goal);
    expect(g.count).toBeGreaterThan(1500);
    // sampleAt(t) at a split time is at that line (±1.5 m at ≤ 45 m/s / 30 Hz interpolation)
    const p = createGhostSample();
    g.sampleAt(sim.timing.splits[0], p);
    expect(Math.abs(p.sU - lines[0])).toBeLessThan(1.5);
  });
});
