// Engine sound (SPEC 7.2): sawtooth + square (+7 cent) → soft clip → lowpass → gain, driven by a
// virtual 6-speed gearbox. engineModel() is pure (tests/audio.test.ts).
import { AUDIO, ENGINE } from '../config/audio';
import type { AudioEngine } from './AudioEngine';

export interface EngineModel {
  gear: number; // 1..6 (0 while revving in READY)
  rpm: number; // 0..1
  f0: number; // Hz
}

/** Gear and rpm for speed v (m/s); `revving` = READY (free revs from the throttle). */
export function engineModel(v: number, throttle: number, revving: boolean, out: EngineModel = { gear: 0, rpm: 0, f0: 0 }): EngineModel {
  const e = ENGINE;
  if (revving) {
    out.gear = 0;
    out.rpm = e.READY_RPM + e.READY_THROTTLE * throttle;
  } else {
    const s = e.SHIFT;
    const av = Math.abs(v);
    let g = 1;
    while (g < s.length - 1 && av >= s[g]) g++;
    const lo = s[g - 1];
    const hi = s[g];
    out.gear = g;
    out.rpm = e.RPM_LOW + e.RPM_SPAN * Math.min(1, Math.max(0, (av - lo) / (hi - lo)));
  }
  out.f0 = e.F0_BASE + e.F0_RPM * out.rpm;
  return out;
}

function softClipCurve(k: number, n = 1024): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x) / norm;
  }
  return c;
}

export class EngineSound {
  private saw: OscillatorNode;
  private sq: OscillatorNode;
  private filter: BiquadFilterNode;
  private out: GainNode;
  private model: EngineModel = { gear: 0, rpm: 0, f0: 0 };
  private lastGear = 0;
  private dipUntil = 0;

  constructor(private a: AudioEngine) {
    const ctx = a.ctx;
    const e = ENGINE;
    this.saw = ctx.createOscillator();
    this.saw.type = 'sawtooth';
    this.sq = ctx.createOscillator();
    this.sq.type = 'square';
    this.sq.detune.value = e.DETUNE;
    const mix = ctx.createGain();
    mix.gain.value = 0.5;
    const shaper = ctx.createWaveShaper();
    shaper.curve = softClipCurve(e.SHAPER_K);
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.Q.value = e.FILTER_Q;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.saw.connect(mix);
    this.sq.connect(mix);
    mix.connect(shaper).connect(this.filter).connect(this.out).connect(a.engineBus);
    this.saw.start();
    this.sq.start();
  }

  /** @param pitch extra pitch factor (FINISH slow-mo: timeScale^0.5) */
  /** extraRpm: added to the rpm for the pitch (free spin in the air, SPEC 7.2 v1.1). */
  update(v: number, throttle: number, boostEnv: number, revving: boolean, pitch: number, extraRpm = 0): void {
    const e = ENGINE;
    const now = this.a.now;
    const m = engineModel(v, throttle, revving, this.model);
    if (m.gear > this.lastGear && this.lastGear > 0) this.dipUntil = now + e.SHIFT_DIP_TIME;
    this.lastGear = m.gear;
    const tau = AUDIO.PARAM_TAU;
    const f = (m.f0 + e.F0_RPM * extraRpm) * pitch;
    this.saw.frequency.setTargetAtTime(f, now, tau);
    this.sq.frequency.setTargetAtTime(f, now, tau);
    this.filter.frequency.setTargetAtTime(
      e.CUTOFF_BASE + e.CUTOFF_THROTTLE * throttle * m.rpm + e.CUTOFF_BOOST * boostEnv,
      now,
      tau,
    );
    let gain = e.GAIN_BASE + e.GAIN_THROTTLE * throttle + e.GAIN_BOOST * boostEnv;
    if (now < this.dipUntil) gain *= e.SHIFT_DIP;
    this.out.gain.setTargetAtTime(gain, now, tau);
  }

  /** Retry: fade out fast (the next update brings the idle back). Crash: a slower tau. */
  silence(tau = AUDIO.RETRY_TAU): void {
    this.out.gain.setTargetAtTime(0, this.a.now, tau);
    this.lastGear = 0;
  }
}
