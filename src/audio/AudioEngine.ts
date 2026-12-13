// Web Audio graph (SPEC 7.1): buses (engine / sfx / ui) → master gain → lowpass (FINISH slow-mo)
// → compressor → destination. Created at boot (suspended), resumed on the first key / tap.
// One-shots go through a voice limiter (oldest stopped beyond MAX_VOICES) and a merge gate (the
// same SE within MERGE_WINDOW plays once). VoiceLimiter / SfxGate have no Web Audio dependency.
import { AUDIO } from '../config/audio';

export interface Voice {
  end: number; // context time the voice is done
  stop(): void;
}

/** Keeps at most `max` voices; adding one beyond stops the oldest. */
export class VoiceLimiter {
  readonly voices: Voice[] = [];

  constructor(private max = AUDIO.MAX_VOICES) {}

  add(v: Voice, now: number): void {
    this.prune(now);
    while (this.voices.length >= this.max) this.voices.shift()!.stop();
    this.voices.push(v);
  }

  prune(now: number): void {
    let k = 0;
    for (const v of this.voices) if (v.end > now) this.voices[k++] = v;
    this.voices.length = k;
  }

  stopAll(): void {
    for (const v of this.voices) v.stop();
    this.voices.length = 0;
  }
}

/** Same-kind SE within `window` seconds are merged into the first. */
export class SfxGate {
  private last = new Map<string, number>();

  constructor(private window = AUDIO.MERGE_WINDOW) {}

  allow(kind: string, now: number): boolean {
    const t = this.last.get(kind);
    if (t !== undefined && now - t < this.window) return false;
    this.last.set(kind, now);
    return true;
  }

  reset(): void {
    this.last.clear();
  }
}

export class AudioEngine {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly lowpass: BiquadFilterNode;
  readonly engineBus: GainNode;
  readonly sfxBus: GainNode;
  readonly uiBus: GainNode;
  readonly noise: AudioBuffer;
  readonly voices = new VoiceLimiter();
  readonly gate = new SfxGate();
  private volume = 1;
  private muted = false;
  /** v1.4: the page is in the background (AudioFocus): master cut at once. */
  private background = false;

  constructor() {
    const Ctor: typeof AudioContext =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctor();
    const ctx = this.ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = AUDIO.COMP_THRESHOLD;
    comp.ratio.value = AUDIO.COMP_RATIO;
    comp.connect(ctx.destination);
    this.lowpass = ctx.createBiquadFilter();
    this.lowpass.type = 'lowpass';
    this.lowpass.frequency.value = AUDIO.OPEN_LOWPASS;
    this.lowpass.connect(comp);
    this.master = ctx.createGain();
    this.master.gain.value = AUDIO.MASTER_VOLUME;
    this.master.connect(this.lowpass);
    const bus = (g: number) => {
      const n = ctx.createGain();
      n.gain.value = g;
      n.connect(this.master);
      return n;
    };
    this.engineBus = bus(AUDIO.BUS_ENGINE);
    this.sfxBus = bus(AUDIO.BUS_SFX);
    this.uiBus = bus(AUDIO.BUS_UI);

    const len = Math.floor(ctx.sampleRate * AUDIO.NOISE_SECONDS);
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // browsers start the context suspended until a user gesture
    const resume = () => {
      if (ctx.state !== 'running') void ctx.resume();
      if (ctx.state === 'running') {
        window.removeEventListener('keydown', resume);
        window.removeEventListener('pointerdown', resume);
      }
    };
    window.addEventListener('keydown', resume);
    window.addEventListener('pointerdown', resume);
  }

  get now(): number {
    return this.ctx.currentTime;
  }

  get running(): boolean {
    return this.ctx.state === 'running';
  }

  /** User volume 0..1 (SPEC 5.6). */
  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.applyGain();
  }

  /** PAUSED: master to 0 (volume kept). */
  setMuted(on: boolean): void {
    if (on === this.muted) return;
    this.muted = on;
    this.applyGain();
  }

  private applyGain(): void {
    const off = this.muted || this.background;
    this.master.gain.setTargetAtTime(off ? 0 : AUDIO.MASTER_VOLUME * this.volume, this.now, AUDIO.PARAM_TAU);
  }

  /** v1.4 background (SPEC 7.1, AudioFocus): master to 0 at once (no fade), or back to the volume. */
  setBackground(on: boolean): void {
    if (on === this.background) return;
    this.background = on;
    const g = this.master.gain;
    g.cancelScheduledValues(this.now);
    if (on) g.setValueAtTime(0, this.now);
    else this.applyGain();
  }

  /** Stop the audio clock (background / pause): nothing sounds, loops resume where they were. */
  suspend(): void {
    if (this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
  }

  /** Restart the audio clock (may be refused without a user gesture: retried on the next one). */
  resume(): void {
    if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {});
  }

  /** FINISH slow-mo: master lowpass while timeScale < 1. */
  setSlow(slow: boolean): void {
    this.lowpass.frequency.setTargetAtTime(slow ? AUDIO.SLOW_LOWPASS : AUDIO.OPEN_LOWPASS, this.now, AUDIO.PARAM_TAU);
  }

  /** Looping white-noise source (started). */
  noiseLoop(): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.start();
    return src;
  }
}
