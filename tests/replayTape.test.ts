// v1.8 replay (docs/SPEC_REPLAY_AND_PHOTO.md 2.2 / 6.1): the intent ramp shared by the live input and the
// replay (bit-identical to the pre-1.8 Input.sample), and the HDAR input tape (round trip, rejection, size).
import { describe, expect, it } from 'vitest';
import { Input } from '../src/core/Input';

import { FIXED_DT } from '../src/config/tuning';
import { COURSES } from '../src/courses';
import { copyDriveRamp, createDriveRamp, INPUT_RATES, intentOf, rampDrive, type InputRates } from '../src/gameplay/DriveIntent';
import { base64ToBytes, bytesToBase64 } from '../src/gameplay/Ghost';
import { decodeTape, encodeTape, encodeTapeBytes, rleEncode, TapeRecorder, type ReplayTape, type TapeHeader } from '../src/gameplay/ReplayTape';
import type { DriveInput } from '../src/physics/CarPhysics';

function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The pre-1.8 Input.sample ramp, frozen here as the reference (git HEAD before the split). */
class OldRamp {
  readonly d: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false, steerDir: 0 };
  private leftWas = false;
  private rightWas = false;
  private lastSide: -1 | 0 | 1 = 0;
  private static ramp(v: number, target: number, up: number, down: number, dt: number): number {
    if (v < target) return Math.min(target, v + dt / up);
    if (v > target) return Math.max(target, v - dt / down);
    return v;
  }
  sample(throttle: boolean, brake: boolean, left: boolean, right: boolean, drift: boolean, dt: number, r: InputRates): void {
    const d = this.d;
    const accel = throttle && !brake;
    d.throttle = OldRamp.ramp(d.throttle, accel ? 1 : 0, r.throttleUp, r.throttleDown, dt);
    d.brake = OldRamp.ramp(d.brake, brake ? 1 : 0, r.brakeUp, r.brakeDown, dt);
    d.drift = drift;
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
}

function key(t: EventTarget, type: 'keydown' | 'keyup', code: string): void {
  t.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }));
}

describe('rampDrive (live input = replay)', () => {
  it('is bit-identical to the pre-1.8 Input ramp for random key sequences', () => {
    const rnd = mulberry32(5);
    const old = new OldRamp();
    const st = createDriveRamp();
    const held = [false, false, false, false, false];
    for (let i = 0; i < 20000; i++) {
      if (rnd() < 0.05) {
        const k = Math.floor(rnd() * 5);
        held[k] = !held[k];
      }
      const [th, br, l, r, dr] = held;
      old.sample(th, br, l, r, dr, FIXED_DT, INPUT_RATES);
      const d = rampDrive(st, intentOf(th, br, l, r, dr), FIXED_DT);
      expect(d.throttle).toBe(old.d.throttle);
      expect(d.brake).toBe(old.d.brake);
      expect(d.steer).toBe(old.d.steer);
      expect(d.steerDir).toBe(old.d.steerDir);
      expect(d.drift).toBe(old.d.drift);
    }
  });

  it('Input records intents that replay to exactly its drive values (from a READY pre-set)', () => {
    const t = new EventTarget();
    const inp = new Input(t);
    const codes = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space'];
    const rnd = mulberry32(11);
    key(t, 'keydown', 'KeyW');
    key(t, 'keydown', 'KeyD');
    for (let i = 0; i < 300; i++) inp.sample(FIXED_DT); // READY
    const st = copyDriveRamp(inp.ramp, createDriveRamp());
    for (let i = 0; i < 6000; i++) {
      if (rnd() < 0.04) key(t, rnd() < 0.5 ? 'keydown' : 'keyup', codes[Math.floor(rnd() * codes.length)]);
      inp.autoAccel = i > 3000 && i < 4000;
      inp.sample(FIXED_DT);
      const d = rampDrive(st, inp.intent, FIXED_DT);
      expect(d).toEqual(inp.drive);
    }
  });
});

function header(over: Partial<TapeHeader> = {}): TapeHeader {
  const ramp0 = createDriveRamp();
  ramp0.drive.throttle = 0.625;
  ramp0.drive.steer = -0.3125;
  ramp0.drive.steerDir = -1;
  ramp0.leftWas = true;
  ramp0.lastSide = -1;
  return {
    courseId: COURSES[0].id,
    courseVersion: COURSES[0].version,
    mode: 'survival',
    driver: 'human',
    trafficSeed: 0xdeadbeef,
    bosoMode: 'auto',
    bosoPattern: 'trio',
    flags: { trafficFrozen: false, contactsOff: true, noDamage: false, noCourseOut: true, traffic: true },
    skin: 'panda',
    ramp0,
    carSteer0: -0.3125,
    ...over,
  };
}

function record(h: TapeHeader, intents: number[], outcome: ReplayTape['outcome'] = 'goal'): ReplayTape {
  const rec = new TapeRecorder();
  rec.begin(h);
  for (const i of intents) rec.push(i);
  return rec.finish(outcome, 61234.4, 123.25, -45.5)!;
}

/** A plausible minute of driving: held keys, 10–25 changes a second. */
function minute(seed: number): number[] {
  const rnd = mulberry32(seed);
  const out: number[] = [];
  let cur = 1;
  for (let i = 0; i < 60 / FIXED_DT; i++) {
    if (rnd() < 18 * FIXED_DT) cur = (cur ^ (1 << Math.floor(rnd() * 5))) & 31;
    out.push(cur);
  }
  return out;
}

describe('HDAR input tape', () => {
  it('round-trips the header, the ramp state and every intent', () => {
    const h = header();
    const t = record(h, minute(1));
    const back = decodeTape(encodeTape(t), { courseId: h.courseId, courseVersion: h.courseVersion, mode: 'survival' })!;
    expect(back).not.toBeNull();
    expect(back.intents).toEqual(t.intents);
    expect(back.steps).toBe(t.steps);
    expect(back.timeMs).toBe(61234);
    expect(back.outcome).toBe('goal');
    expect(back.endX).toBeCloseTo(123.25, 5);
    expect(back.endZ).toBeCloseTo(-45.5, 5);
    // steerDir is not stored: rampDrive sets it again on the first step from the intent
    expect({ ...back.ramp0, drive: { ...back.ramp0.drive, steerDir: h.ramp0.drive.steerDir } }).toEqual(h.ramp0);
    expect(back.carSteer0).toBe(h.carSteer0);
    expect({ ...back, intents: null, ramp0: null }).toEqual({ ...t, intents: null, ramp0: null, endX: back.endX, endZ: back.endZ });
  });

  it('keeps every outcome / mode / driver / bosozoku setting', () => {
    for (const outcome of ['goal', 'dnf', 'crash', 'courseOut'] as const) {
      for (const bosoPattern of [null, 'snake', 'trio'] as const) {
        const h = header({ mode: 'timeattack', bosoMode: 'off', bosoPattern, flags: { trafficFrozen: true, contactsOff: false, noDamage: true, noCourseOut: false, traffic: false } });
        const b = decodeTape(encodeTape(record(h, [1, 1, 3, 17], outcome)))!;
        expect(b.outcome).toBe(outcome);
        expect(b.bosoPattern).toBe(bosoPattern);
        expect(b.mode).toBe('timeattack');
        expect(b.flags).toEqual(h.flags);
      }
    }
    const bot = record(header({ driver: 'bot' }), [0, 0, 0, 0, 0]);
    expect(bot.intents.length).toBe(0);
    const b = decodeTape(encodeTape(bot))!;
    expect(b.driver).toBe('bot');
    expect(b.steps).toBe(5);
  });

  it('rejects another course / version / mode, a broken magic, truncation and garbage', () => {
    const h = header();
    const data = encodeTape(record(h, minute(2)));
    expect(decodeTape(data, { courseId: 'other', courseVersion: h.courseVersion })).toBeNull();
    expect(decodeTape(data, { courseId: h.courseId, courseVersion: h.courseVersion + 1 })).toBeNull();
    expect(decodeTape(data, { courseId: h.courseId, courseVersion: h.courseVersion, mode: 'timeattack' })).toBeNull();
    const bytes = base64ToBytes(data)!;
    const bad = bytes.slice();
    bad[0] = 0;
    expect(decodeTape(bytesToBase64(bad))).toBeNull();
    expect(decodeTape(bytesToBase64(bytes.slice(0, bytes.length - 3)))).toBeNull();
    expect(decodeTape('not base64 !!')).toBeNull();
    expect(decodeTape('')).toBeNull();
  });

  it('a minute of driving stays a few KB (≤ 8 KB base64)', () => {
    for (const seed of [3, 4, 5]) {
      const t = record(header(), minute(seed));
      expect(t.steps).toBe(Math.round(60 / FIXED_DT));
      expect(encodeTapeBytes(t).length).toBeLessThan(6 * 1024);
      expect(encodeTape(t).length).toBeLessThan(8 * 1024);
    }
    expect(rleEncode(new Uint8Array(10000).fill(5))).toEqual([5, 0x90, 0x4e]); // one run, varint 10000
  });

});
