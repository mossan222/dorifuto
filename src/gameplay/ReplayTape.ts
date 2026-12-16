// Input tape `HDAR` (docs/SPEC_REPLAY_AND_PHOTO.md 2.2). Pure TS. One intent byte per timed fixed step plus
// what the run needs to be re-simulated exactly (course, mode, traffic seed, bosozoku draw, debug flags, the
// analog state at GO); run-length encoded. Binary layout (little endian):
//   'HDAR' | u16 format | u16 courseVersion | u8 mode | u8 driver (0 human / 1 bot) | u32 trafficSeed |
//   u8 bosoMode (0 auto / 1 on / 2 off) | u8 bosoPattern (0 snake / 1 trio / 255 none) | u8 flags | u8 skin |
//   f64 throttle0 | f64 brake0 | f64 steer0 | f64 carSteer0 | u8 side0 (bit0 leftWas, bit1 rightWas,
//   bits2–3 lastSide + 1) | u32 steps | u8 outcome (0 goal / 1 dnf / 2 crash / 3 courseOut) | u32 timeMs |
//   f32 endX | f32 endZ | u16 idLength | courseId (ASCII) | (u8 intent, varint runLength)…
// flags: bit0 trafficFrozen, bit1 contactsOff, bit2 noDamage, bit3 noCourseOut, bit4 traffic off.
// Stored as base64 (localStorage, PB only).
import { REPLAY } from '../config/replay';
import { SKIN_IDS, type SkinId } from '../config/skins';
import type { BosozokuMode, BosozokuPattern } from './Bosozoku';
import { createDriveRamp, type DriveRamp } from './DriveIntent';
import { GAME_MODES, type GameMode } from './GameMode';
import { base64ToBytes, bytesToBase64 } from './Ghost';

export type TapeOutcome = 'goal' | 'dnf' | 'crash' | 'courseOut';
export type TapeDriver = 'human' | 'bot';

export interface TapeFlags {
  trafficFrozen: boolean;
  contactsOff: boolean;
  noDamage: boolean;
  noCourseOut: boolean;
  /** Traffic on (?traffic=0 turns it off). */
  traffic: boolean;
}

/** Everything needed to start the re-simulation from the grid. */
export interface TapeHeader {
  courseId: string;
  courseVersion: number;
  mode: GameMode;
  driver: TapeDriver;
  trafficSeed: number;
  bosoMode: BosozokuMode;
  bosoPattern: BosozokuPattern | null;
  flags: TapeFlags;
  skin: SkinId;
  /** Input ramp state when PLAYING started (READY pre-set). */
  ramp0: DriveRamp;
  /** car.steer at GO (READY copies the input steer into the car). */
  carSteer0: number;
}

export interface ReplayTape extends TapeHeader {
  /** Timed fixed steps of the run (PLAYING). */
  steps: number;
  outcome: TapeOutcome;
  /** Race time of the end (goal / DNF limit / crash time), ms. */
  timeMs: number;
  /** Car position after the last step (re-simulation check). */
  endX: number;
  endZ: number;
  /** One intent byte per step (DriveIntent INTENT; empty for the bot). */
  intents: Uint8Array;
}

const MAGIC = [0x48, 0x44, 0x41, 0x52]; // 'HDAR'
const BOSO_MODES: readonly BosozokuMode[] = ['auto', 'on', 'off'];
const BOSO_PATTERNS: readonly BosozokuPattern[] = ['snake', 'trio'];
const OUTCOMES: readonly TapeOutcome[] = ['goal', 'dnf', 'crash', 'courseOut'];
const HEAD = 4 + 2 + 2 + 1 + 1 + 4 + 1 + 1 + 1 + 1 + 8 * 4 + 1 + 4 + 1 + 4 + 4 + 4 + 2;

/** Records the intents of one run (PLAYING): begin at GO, push every timed step, finish at the end. */
export class TapeRecorder {
  private buf: Uint8Array = new Uint8Array(8192);
  private n = 0;
  private header: TapeHeader | null = null;

  /** Start a new run (copies the header and its ramp state). */
  begin(h: TapeHeader): void {
    const ramp0 = createDriveRamp();
    const a = h.ramp0;
    Object.assign(ramp0.drive, { throttle: a.drive.throttle, brake: a.drive.brake, steer: a.drive.steer, drift: a.drive.drift, steerDir: a.drive.steerDir ?? 0 });
    ramp0.leftWas = a.leftWas;
    ramp0.rightWas = a.rightWas;
    ramp0.lastSide = a.lastSide;
    this.header = { ...h, flags: { ...h.flags }, ramp0 };
    this.n = 0;
  }

  /** Drop the run (retry, room race). */
  clear(): void {
    this.header = null;
    this.n = 0;
  }

  get recording(): boolean {
    return this.header !== null;
  }

  get steps(): number {
    return this.n;
  }

  push(intent: number): void {
    if (!this.header) return;
    if (this.n >= this.buf.length) {
      const b = new Uint8Array(this.buf.length * 2);
      b.set(this.buf);
      this.buf = b;
    }
    this.buf[this.n++] = intent & 255;
  }

  /** The finished tape (null when no run is recording). Stops recording. */
  finish(outcome: TapeOutcome, timeMs: number, endX: number, endZ: number): ReplayTape | null {
    const h = this.header;
    if (!h) return null;
    this.header = null;
    const steps = this.n;
    return {
      ...h,
      steps,
      outcome,
      timeMs: Math.max(0, Math.round(timeMs)),
      endX,
      endZ,
      intents: h.driver === 'bot' ? new Uint8Array(0) : this.buf.slice(0, steps),
    };
  }
}

function flagsByte(f: TapeFlags): number {
  return (f.trafficFrozen ? 1 : 0) | (f.contactsOff ? 2 : 0) | (f.noDamage ? 4 : 0) | (f.noCourseOut ? 8 : 0) | (f.traffic ? 0 : 16);
}

function pushVarint(out: number[], v: number): void {
  let x = v >>> 0;
  while (x >= 0x80) {
    out.push((x & 0x7f) | 0x80);
    x >>>= 7;
  }
  out.push(x);
}

/** RLE of the intents: (intent, runLength varint) pairs. */
export function rleEncode(intents: Uint8Array): number[] {
  const out: number[] = [];
  let i = 0;
  while (i < intents.length) {
    const v = intents[i];
    let j = i + 1;
    while (j < intents.length && intents[j] === v) j++;
    out.push(v);
    pushVarint(out, j - i);
    i = j;
  }
  return out;
}

/** Bytes of a tape (before base64). */
export function encodeTapeBytes(t: ReplayTape): Uint8Array {
  const id = t.courseId.slice(0, 255);
  const rle = t.driver === 'bot' ? [] : rleEncode(t.intents);
  const bytes = new Uint8Array(HEAD + id.length + rle.length);
  const dv = new DataView(bytes.buffer);
  MAGIC.forEach((c, i) => (bytes[i] = c));
  let o = 4;
  dv.setUint16(o, REPLAY.FORMAT_VERSION, true);
  dv.setUint16((o += 2), t.courseVersion, true);
  dv.setUint8((o += 2), Math.max(0, GAME_MODES.indexOf(t.mode)));
  dv.setUint8((o += 1), t.driver === 'bot' ? 1 : 0);
  dv.setUint32((o += 1), t.trafficSeed >>> 0, true);
  dv.setUint8((o += 4), Math.max(0, BOSO_MODES.indexOf(t.bosoMode)));
  dv.setUint8((o += 1), t.bosoPattern === null ? 255 : BOSO_PATTERNS.indexOf(t.bosoPattern));
  dv.setUint8((o += 1), flagsByte(t.flags));
  dv.setUint8((o += 1), Math.max(0, SKIN_IDS.indexOf(t.skin)));
  const d = t.ramp0.drive;
  dv.setFloat64((o += 1), d.throttle, true);
  dv.setFloat64((o += 8), d.brake, true);
  dv.setFloat64((o += 8), d.steer, true);
  dv.setFloat64((o += 8), t.carSteer0, true);
  dv.setUint8((o += 8), (t.ramp0.leftWas ? 1 : 0) | (t.ramp0.rightWas ? 2 : 0) | ((t.ramp0.lastSide + 1) << 2));
  dv.setUint32((o += 1), t.steps, true);
  dv.setUint8((o += 4), OUTCOMES.indexOf(t.outcome));
  dv.setUint32((o += 1), t.timeMs, true);
  dv.setFloat32((o += 4), t.endX, true);
  dv.setFloat32((o += 4), t.endZ, true);
  dv.setUint16((o += 4), id.length, true);
  o += 2;
  for (let i = 0; i < id.length; i++) bytes[o++] = id.charCodeAt(i) & 127;
  bytes.set(rle, o);
  return bytes;
}

export function encodeTape(t: ReplayTape): string {
  return bytesToBase64(encodeTapeBytes(t));
}

/** Course a tape must belong to (decode rejects any other id / version). */
export interface TapeExpect {
  courseId: string;
  courseVersion: number;
  mode?: GameMode;
}

/** Decode base64 data; null when broken, of another format, course, version or mode. */
export function decodeTape(b64: string, expect?: TapeExpect): ReplayTape | null {
  const bytes = base64ToBytes(b64);
  if (!bytes || bytes.length < HEAD) return null;
  for (let i = 0; i < 4; i++) if (bytes[i] !== MAGIC[i]) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 4;
  if (dv.getUint16(o, true) !== REPLAY.FORMAT_VERSION) return null;
  const courseVersion = dv.getUint16((o += 2), true);
  const mode = GAME_MODES[dv.getUint8((o += 2))];
  const driverB = dv.getUint8((o += 1));
  const trafficSeed = dv.getUint32((o += 1), true);
  const bosoMode = BOSO_MODES[dv.getUint8((o += 4))];
  const patB = dv.getUint8((o += 1));
  const flagsB = dv.getUint8((o += 1));
  const skin = SKIN_IDS[dv.getUint8((o += 1))];
  const throttle0 = dv.getFloat64((o += 1), true);
  const brake0 = dv.getFloat64((o += 8), true);
  const steer0 = dv.getFloat64((o += 8), true);
  const carSteer0 = dv.getFloat64((o += 8), true);
  const side = dv.getUint8((o += 8));
  const steps = dv.getUint32((o += 1), true);
  const outcome = OUTCOMES[dv.getUint8((o += 4))];
  const timeMs = dv.getUint32((o += 1), true);
  const endX = dv.getFloat32((o += 4), true);
  const endZ = dv.getFloat32((o += 4), true);
  const idLen = dv.getUint16((o += 4), true);
  o += 2;
  if (!mode || driverB > 1 || !bosoMode || (patB !== 255 && patB >= BOSO_PATTERNS.length) || !skin || !outcome || flagsB > 31) return null;
  if (![throttle0, brake0, steer0, carSteer0, endX, endZ].every(Number.isFinite)) return null;
  const lastSide = (side >> 2) - 1;
  if (side > 15 || lastSide < -1 || lastSide > 1) return null;
  if (o + idLen > bytes.length) return null;
  let courseId = '';
  for (let i = 0; i < idLen; i++) courseId += String.fromCharCode(bytes[o++]);
  if (expect && (expect.courseId !== courseId || expect.courseVersion !== courseVersion || (expect.mode !== undefined && expect.mode !== mode))) return null;
  const driver: TapeDriver = driverB === 1 ? 'bot' : 'human';
  const intents = new Uint8Array(driver === 'bot' ? 0 : steps);
  if (driver === 'human') {
    let k = 0;
    while (o < bytes.length) {
      const v = bytes[o++];
      let run = 0;
      let shift = 0;
      for (;;) {
        if (o >= bytes.length || shift > 28) return null;
        const b = bytes[o++];
        run |= (b & 0x7f) << shift;
        if (!(b & 0x80)) break;
        shift += 7;
      }
      if (run <= 0 || k + run > steps || v > 31) return null;
      intents.fill(v, k, k + run);
      k += run;
    }
    if (k !== steps) return null;
  } else if (o !== bytes.length) return null;
  const ramp0 = createDriveRamp();
  ramp0.drive.throttle = throttle0;
  ramp0.drive.brake = brake0;
  ramp0.drive.steer = steer0;
  ramp0.leftWas = (side & 1) !== 0;
  ramp0.rightWas = (side & 2) !== 0;
  ramp0.lastSide = lastSide as -1 | 0 | 1;
  return {
    courseId,
    courseVersion,
    mode,
    driver,
    trafficSeed,
    bosoMode,
    bosoPattern: patB === 255 ? null : BOSO_PATTERNS[patB],
    flags: {
      trafficFrozen: (flagsB & 1) !== 0,
      contactsOff: (flagsB & 2) !== 0,
      noDamage: (flagsB & 4) !== 0,
      noCourseOut: (flagsB & 8) !== 0,
      traffic: (flagsB & 16) === 0,
    },
    skin,
    ramp0,
    carSteer0,
    steps,
    outcome,
    timeMs,
    endX,
    endZ,
    intents,
  };
}
