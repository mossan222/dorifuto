// Continuous sounds (SPEC 7.2): turbo whine, wind, tyre squeal, mini-turbo charge tone and wall
// scrape. Parameters follow the game state every frame via setTargetAtTime; retry fades them out.
import { AUDIO, LOOPS } from '../config/audio';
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
  }

  update(s: LoopState): void {
    const L = LOOPS;
    const now = this.a.now;
    const tau = AUDIO.PARAM_TAU;
    const set = (p: AudioParam, v: number, t = tau) => p.setTargetAtTime(v, now, t);

    set(this.turbo.osc!.frequency, L.TURBO_F + L.TURBO_F_BOOST * s.boostEnv);
    set(this.turbo.gain.gain, L.TURBO_GAIN * s.boostEnv);

    set(this.wind.filter!.frequency, L.WIND_CUTOFF + L.WIND_CUTOFF_V * s.speed);
    set(this.wind.gain.gain, L.WIND_GAIN + L.WIND_GAIN_V * clamp01((s.speed - L.WIND_FROM) / L.WIND_RANGE));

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
  }

  /** Retry: every loop out within ~30 ms (crash: a slower tau, SPEC 7.2). */
  silence(tau = AUDIO.RETRY_TAU): void {
    const now = this.a.now;
    for (const l of [this.turbo, this.wind, this.squeal, this.charge, this.scrape]) {
      l.gain.gain.cancelScheduledValues(now);
      l.gain.gain.setTargetAtTime(0, now, tau);
    }
  }
}
