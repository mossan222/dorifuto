// Continuous sounds (SPEC 7.2): turbo whine, wind, tyre squeal, mini-turbo charge tone and wall
// scrape. Parameters follow the game state every frame via setTargetAtTime; retry fades them out.
import { AUDIO, LOOPS } from '../config/audio';
import { RAIN_AUDIO } from '../config/weather';
import { clamp01 } from '../physics/math2d';
import type { AudioEngine } from './AudioEngine';

export interface LoopState {
  speed: number; // m/s
  boostEnv: number;
  drifting: boolean;
  /** Drift angle intensity 0..1 (squeal gain). */
  driftK: number;
  mtLevel: number; // 0..3
  /** Charge progress inside the current level 0..1. */
  chargeProgress: number;
  scraping: boolean;
  /** v1.1 wall near-pin closeness 0..1 (1 − g/PIN_GAP while active, else 0) and the wall side. */
  pinK?: number;
  pinSide?: number;
  /** v1.1 bosozoku exhaust: distance gain 0..1 (1/(1 + Δs/30), 0 when none) and pan −1..1. */
  bosoK?: number;
  bosoPan?: number;
  /** v1.3 air time of the current flight (s; 0 on the ground): the wind swells after WIND_AIR_FROM. */
  airTime?: number;
  /** v1.7 rain density 0..1 (0 = dry) and the cockpit view (rain on the roof: muffled, louder). */
  rain?: number;
  cabin?: boolean;
}

interface Loop {
  gain: GainNode;
  filter?: BiquadFilterNode;
  osc?: OscillatorNode;
}

export class LoopSounds {
  private turbo: Loop;
  private wind: Loop;
  private squeal: Loop;
  private charge: Loop;
  private scrape: Loop;
  private pin: Loop;
  private pinPan: StereoPannerNode | null = null;
  private bosoSaw: Loop;
  private bosoNoise: Loop;
  private bosoPan: StereoPannerNode | null = null;
  /** v1.7 rain: noise → bandpass → lowpass (muffled in the cabin) → gain. */
  private rain: Loop;
  private rainLow: BiquadFilterNode;

  constructor(private a: AudioEngine) {
    const ctx = a.ctx;
    const gain = () => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(a.sfxBus);
      return g;
    };
    const osc = (type: OscillatorType): Loop => {
      const g = gain();
      const o = ctx.createOscillator();
      o.type = type;
      o.connect(g);
      o.start();
      return { gain: g, osc: o };
    };
    const noise = (type: BiquadFilterType, q: number): Loop => {
      const g = gain();
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.Q.value = q;
      a.noiseLoop().connect(f).connect(g);
      return { gain: g, filter: f };
    };
    this.turbo = osc('sine');
    this.charge = osc('sine');
    this.wind = noise('lowpass', 0.7);
    this.squeal = noise('bandpass', LOOPS.SQUEAL_Q);
    this.scrape = noise('bandpass', LOOPS.SCRAPE_Q);
    // near-pin hiss, panned toward the wall
    {
      const g = ctx.createGain();
      g.gain.value = 0;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = LOOPS.PIN_Q;
      f.frequency.value = LOOPS.PIN_F;
      a.noiseLoop().connect(f).connect(g);
      if (typeof ctx.createStereoPanner === 'function') {
        this.pinPan = ctx.createStereoPanner();
        g.connect(this.pinPan).connect(a.sfxBus);
      } else g.connect(a.sfxBus);
      this.pin = { gain: g, filter: f };
    }
    // bosozoku exhaust: sawtooth + lowpass noise through one panner
    {
      const out = ctx.createGain();
      if (typeof ctx.createStereoPanner === 'function') {
        this.bosoPan = ctx.createStereoPanner();
        out.connect(this.bosoPan).connect(a.sfxBus);
      } else out.connect(a.sfxBus);
      const sg = ctx.createGain();
      sg.gain.value = 0;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = LOOPS.BOSO_F;
      o.connect(sg).connect(out);
      o.start();
      this.bosoSaw = { gain: sg, osc: o };
      const ng = ctx.createGain();
      ng.gain.value = 0;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = LOOPS.BOSO_NOISE_F;
      a.noiseLoop().connect(f).connect(ng).connect(out);
      this.bosoNoise = { gain: ng, filter: f };
    }
    // v1.7 rain
    {
      const g = gain();
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = RAIN_AUDIO.Q;
      f.frequency.value = RAIN_AUDIO.F;
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = RAIN_AUDIO.OPEN_LOWPASS;
      a.noiseLoop().connect(f).connect(low).connect(g);
      this.rain = { gain: g, filter: f };
      this.rainLow = low;
    }
  }

  /** v1.7 rain loop gain for a state (0 when dry). */
  static rainGain(s: Pick<LoopState, 'rain' | 'cabin' | 'speed'>): number {
    const r = clamp01(s.rain ?? 0);
    if (r <= 0) return 0;
    return (RAIN_AUDIO.GAIN * r + RAIN_AUDIO.GAIN_V * r * clamp01(s.speed / 60)) * (s.cabin ? RAIN_AUDIO.CABIN_GAIN : 1);
  }

  update(s: LoopState): void {
    const L = LOOPS;
    const now = this.a.now;
    const tau = AUDIO.PARAM_TAU;
    const set = (p: AudioParam, v: number, t = tau) => p.setTargetAtTime(v, now, t);

    set(this.turbo.osc!.frequency, L.TURBO_F + L.TURBO_F_BOOST * s.boostEnv);
    set(this.turbo.gain.gain, L.TURBO_GAIN * s.boostEnv);

    const air = clamp01(((s.airTime ?? 0) - L.WIND_AIR_FROM) / L.WIND_AIR_RAMP);
    set(this.wind.filter!.frequency, L.WIND_CUTOFF + L.WIND_CUTOFF_V * s.speed + L.WIND_AIR_CUTOFF * air);
    set(this.wind.gain.gain, L.WIND_GAIN + L.WIND_GAIN_V * clamp01((s.speed - L.WIND_FROM) / L.WIND_RANGE) + L.WIND_AIR_GAIN * air);

    const lv = Math.max(0, Math.min(3, Math.floor(s.mtLevel)));
    set(this.squeal.filter!.frequency, L.SQUEAL_F * (1 + L.SQUEAL_F_LEVEL * lv));
    // attack / release ≈ 3 time constants
    set(
      this.squeal.gain.gain,
      s.drifting ? L.SQUEAL_GAIN + L.SQUEAL_GAIN_K * clamp01(s.driftK) : 0,
      (s.drifting ? L.SQUEAL_ATTACK : L.SQUEAL_RELEASE) / 3,
    );

    set(this.charge.osc!.frequency, L.CHARGE_F[lv] * (1 + L.CHARGE_F_PROGRESS * clamp01(s.chargeProgress)));
    set(this.charge.gain.gain, s.drifting ? L.CHARGE_GAIN : 0);

    set(this.scrape.filter!.frequency, L.SCRAPE_F);
    set(this.scrape.gain.gain, s.scraping ? L.SCRAPE_GAIN + L.SCRAPE_GAIN_V * clamp01(s.speed / L.SCRAPE_V) : 0);

    set(this.pin.gain.gain, L.PIN_GAIN * clamp01(s.pinK ?? 0));
    if (this.pinPan) set(this.pinPan.pan, L.PIN_PAN * Math.sign(s.pinSide ?? 0));

    const bk = clamp01(s.bosoK ?? 0);
    set(this.bosoSaw.gain.gain, L.BOSO_SAW_GAIN * bk);
    set(this.bosoNoise.gain.gain, L.BOSO_NOISE_GAIN * bk);
    if (this.bosoPan) set(this.bosoPan.pan, Math.max(-1, Math.min(1, s.bosoPan ?? 0)));

    set(this.rain.gain.gain, LoopSounds.rainGain(s));
    set(this.rainLow.frequency, s.cabin ? RAIN_AUDIO.CABIN_LOWPASS : RAIN_AUDIO.OPEN_LOWPASS);
  }

  /** Retry: every loop out within ~30 ms (crash: a slower tau, SPEC 7.2). */
  silence(tau = AUDIO.RETRY_TAU): void {
    const now = this.a.now;
    for (const l of [this.turbo, this.wind, this.squeal, this.charge, this.scrape, this.pin, this.bosoSaw, this.bosoNoise]) {
      l.gain.gain.cancelScheduledValues(now);
      l.gain.gain.setTargetAtTime(0, now, tau);
    }
  }
}
