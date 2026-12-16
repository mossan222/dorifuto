// One-shot sound effects (SPEC 7.2), all procedural and EventBus driven. Every SE goes through the
// merge gate (same kind within 0.08 s plays once) and the voice limiter (24 at once).
import { SFX, SFX_V11 } from '../config/audio';
import { PHOTO } from '../config/photo';
import { RAIN_AUDIO } from '../config/weather';
import type { EventBus } from '../core/EventBus';
import type { AudioEngine } from './AudioEngine';

const SILENT = 0.0001;

export class Sfx {
  constructor(private a: AudioEngine) {}

  /** Wire the SEs to the game events. */
  subscribe(bus: EventBus): void {
    bus.on('countdown', (e) => this.play('countdown', () => this.countdown(e.n)));
    bus.on('driftLevel', (e) => this.play('driftLevel', () => this.levelUp(e.level)));
    bus.on('driftEnd', (e) => {
      if (e.reason === 'cancel') this.play('driftCancel', () => this.driftCancel());
    });
    bus.on('boost', (e) => {
      if (e.source === 'gate') this.play('gate', () => this.gate());
      else if (e.source === 'mt1' || e.source === 'mt2' || e.source === 'mt3') {
        const lv = e.source === 'mt1' ? 1 : e.source === 'mt2' ? 2 : 3;
        this.play('mt', () => this.burst(lv));
      }
    });
    bus.on('nearMiss', (e) => this.play('nearMiss', () => this.nearMiss(e.side, e.combo)));
    bus.on('checkpoint', (e) => this.play('checkpoint', () => this.checkpoint(e.delta)));
    bus.on('contact', (e) => {
      if (e.kind === 'traffic') this.play('contactTraffic', () => this.contactTraffic(e.sev));
      else this.play('contactWall', () => this.contactWall(e.sev));
    });
    bus.on('goal', (e) => {
      if (!e.dnf) this.play('goal', () => this.goal(e.newRecord));
    });
    bus.on('wrongWay', (e) => {
      if (e.on) this.play('wrongWay', () => this.wrongWay());
    });
    // v1.1
    bus.on('damage', () => this.play('damage', () => this.damage()));
    bus.on('crash', () => this.play('crash', () => this.crash()));
    bus.on('courseOut', (e) => this.play('courseOut', () => this.courseOut(e.kind === 'gap')));
    bus.on('wallPin', (e) => {
      if (e.phase === 'award') this.play('wallPin', () => this.pinAward(e.combo ?? 1));
    });
    bus.on('bosozoku', (e) => {
      if (e.phase === 'spotted') this.play('bosoWarn', () => this.bosoWarn());
    });
    bus.on('takeoff', () => this.play('takeoff', () => this.takeoff()));
    bus.on('land', (e) => this.play('land', () => this.land(e.sev, e.clean)));
  }

  private play(kind: string, fn: () => void): void {
    if (this.a.gate.allow(kind, this.a.now)) fn();
  }

  // ---- building blocks ----

  private envelope(g: GainNode, t0: number, dur: number, peak: number, attack = 0.005): void {
    const p = Math.max(peak, SILENT * 2);
    g.gain.setValueAtTime(SILENT, t0);
    g.gain.exponentialRampToValueAtTime(p, t0 + Math.min(attack, dur * 0.5));
    g.gain.exponentialRampToValueAtTime(SILENT, t0 + dur);
  }

  /** Route through an optional stereo pan (p0 → p1 over dur) to the bus. */
  private chain(gain: GainNode, bus: AudioNode, t0: number, dur: number, pan?: [number, number]): void {
    if (pan) {
      const p = this.a.ctx.createStereoPanner();
      p.pan.setValueAtTime(pan[0], t0);
      p.pan.linearRampToValueAtTime(pan[1], t0 + dur);
      gain.connect(p).connect(bus);
    } else {
      gain.connect(bus);
    }
  }

  /** Schedule the stop and hand the voice to the limiter (the caller has started src at t0). */
  private register(src: AudioScheduledSourceNode, t0: number, dur: number): void {
    src.stop(t0 + dur + 0.02);
    this.a.voices.add(
      {
        end: t0 + dur + 0.02,
        stop: () => {
          try {
            src.stop();
          } catch {
            /* already stopped */
          }
        },
      },
      this.a.now,
    );
  }

  /** Oscillator note with a frequency sweep f0 → f1. */
  tone(type: OscillatorType, f0: number, f1: number, delay: number, dur: number, peak: number, bus: AudioNode = this.a.sfxBus): void {
    const ctx = this.a.ctx;
    const t0 = this.a.now + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    const g = ctx.createGain();
    this.envelope(g, t0, dur, peak);
    o.connect(g);
    this.chain(g, bus, t0, dur);
    o.start(t0);
    this.register(o, t0, dur);
  }

  /** Filtered noise burst with a filter sweep f0 → f1. */
  noise(
    type: BiquadFilterType,
    f0: number,
    f1: number,
    q: number,
    delay: number,
    dur: number,
    peak: number,
    pan?: [number, number],
    bus: AudioNode = this.a.sfxBus,
  ): void {
    const ctx = this.a.ctx;
    const t0 = this.a.now + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.a.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    const g = ctx.createGain();
    this.envelope(g, t0, dur, peak);
    src.connect(f).connect(g);
    this.chain(g, bus, t0, dur, pan);
    src.start(t0, Math.random() * this.a.noise.duration);
    this.register(src, t0, dur);
  }

  // ---- SEs ----

  /** v1.7 wiper turnaround: a short rubber squeak (cockpit view in the rain). */
  wiper(): void {
    const r = RAIN_AUDIO;
    this.play('wiper', () => this.noise('bandpass', r.WIPER_F, r.WIPER_F, r.WIPER_Q, 0, r.WIPER_DUR, r.WIPER_GAIN));
  }

  /** v1.8 photo mode shutter: two short filtered clicks. */
  shutter(): void {
    const c = PHOTO.SHUTTER;
    this.play('shutter', () => {
      this.noise('highpass', c.F, c.F, c.Q, 0, c.CLICK, c.GAIN);
      this.noise('highpass', c.F * 0.7, c.F * 0.7, c.Q, c.GAP, c.CLICK, c.GAIN * 0.8);
    });
  }

  countdown(n: number): void {
    const s = SFX;
    const ui = this.a.uiBus;
    if (n > 0) this.tone('square', s.COUNT_F, s.COUNT_F, 0, s.COUNT_TIME, s.COUNT_GAIN, ui);
    else this.tone('square', s.GO_F, s.GO_F, 0, s.GO_TIME, s.COUNT_GAIN, ui);
  }

  levelUp(level: number): void {
    const s = SFX;
    const f = s.LEVEL_NOTES[Math.max(1, Math.min(3, level))];
    this.tone('triangle', f, f, 0, s.LEVEL_TIME, s.LEVEL_GAIN);
    this.tone('sine', f * 2, f * 2, 0, s.LEVEL_TIME, s.LEVEL_GAIN * s.LEVEL_OCTAVE);
  }

  /** Mini-turbo / gate burst: lowpass noise sweep + sine thump + three pops. */
  burst(level: number): void {
    const s = SFX;
    this.noise('lowpass', s.BURST_NOISE_F[0], s.BURST_NOISE_F[1], 0.7, 0, s.BURST_NOISE_TIME, s.BURST_NOISE_GAIN + s.BURST_NOISE_GAIN_LV * level);
    this.tone('sine', s.BURST_THUMP_F[0], s.BURST_THUMP_F[1], 0, s.BURST_THUMP_TIME, s.BURST_THUMP_GAIN);
    for (const t of s.BURST_POP_TIMES) {
      this.noise('bandpass', s.BURST_POP_F, s.BURST_POP_F, s.BURST_POP_Q, t, s.BURST_POP_TIME, s.BURST_POP_GAIN);
    }
  }

  gate(): void {
    const s = SFX;
    this.burst(3);
    this.noise('bandpass', s.GATE_WHOOSH_F[0], s.GATE_WHOOSH_F[1], 1.5, 0, s.GATE_WHOOSH_TIME, s.GATE_WHOOSH_GAIN);
    this.sparkle();
  }

  sparkle(): void {
    const s = SFX;
    for (const f of s.SPARKLE_F) this.tone('sine', f, f, 0, s.SPARKLE_TIME, s.SPARKLE_GAIN);
  }

  nearMiss(side: number, combo: number): void {
    const s = SFX;
    this.noise('bandpass', s.NEAR_WHOOSH_F[0], s.NEAR_WHOOSH_F[1], 1.5, 0, s.NEAR_WHOOSH_TIME, s.NEAR_WHOOSH_GAIN, [side * s.NEAR_PAN, 0]);
    this.ding(combo);
  }

  /** Near-miss ding: pitch rises with the combo (max +7 semitones). Shared with v1.1 wall pins. */
  ding(combo: number): void {
    const s = SFX;
    const f = nearMissDingFreq(combo);
    this.tone('sine', f, f, 0, s.NEAR_DING_TIME, s.NEAR_DING_GAIN);
  }

  checkpoint(delta: number | null): void {
    const s = SFX;
    const notes = delta === null ? s.CP_NONE : delta < 0 ? s.CP_FAST : s.CP_SLOW;
    notes.forEach((f, i) => this.tone('sine', f, f, i * s.CP_NOTE_TIME, s.CP_NOTE_TIME, s.CP_GAIN, this.a.uiBus));
  }

  contactTraffic(sev: number): void {
    const s = SFX;
    this.noise('lowpass', s.TRAFFIC_NOISE_F, s.TRAFFIC_NOISE_F, 0.7, 0, s.TRAFFIC_NOISE_TIME, s.TRAFFIC_NOISE_GAIN * (0.4 + 0.6 * sev));
    for (const f of s.TRAFFIC_METAL_F) this.tone('square', f, f, 0, s.TRAFFIC_METAL_TIME, s.TRAFFIC_METAL_GAIN * sev);
  }

  contactWall(sev: number): void {
    const s = SFX;
    this.noise('lowpass', s.WALL_NOISE_F, s.WALL_NOISE_F, 0.7, 0, s.WALL_NOISE_TIME, s.WALL_NOISE_GAIN * sev);
  }

  driftCancel(): void {
    const s = SFX;
    this.noise('highpass', s.CANCEL_F, s.CANCEL_F, 0.7, 0, s.CANCEL_TIME, s.CANCEL_GAIN);
  }

  goal(newRecord: boolean): void {
    const s = SFX;
    const ui = this.a.uiBus;
    const n = s.GOAL_NOTES.length;
    s.GOAL_NOTES.forEach((f, i) => this.tone('triangle', f, f, i * s.GOAL_NOTE_TIME, s.GOAL_NOTE_TIME, s.GOAL_GAIN, ui));
    const chordAt = n * s.GOAL_NOTE_TIME;
    for (const f of s.GOAL_NOTES) this.tone('triangle', f, f, chordAt, s.GOAL_CHORD_TIME, s.GOAL_GAIN * 0.6, ui);
    if (newRecord) {
      s.GOAL_NOTES.forEach((f, i) =>
        this.tone('triangle', f * 2, f * 2, chordAt + i * s.GOAL_NOTE_TIME, s.GOAL_NOTE_TIME * 1.5, s.GOAL_GAIN * 0.7, ui),
      );
    }
  }

  /** Damage (v1.1): the traffic contact ×1.3 + a two-tone warning beep. */
  damage(): void {
    const v = SFX_V11;
    this.contactTraffic(v.DAMAGE_CONTACT_MULT);
    v.DAMAGE_BEEP_F.forEach((f, i) => this.tone('square', f, f, i * v.DAMAGE_BEEP_TIME, v.DAMAGE_BEEP_TIME, v.DAMAGE_BEEP_GAIN, this.a.uiBus));
  }

  /** Crash (v1.1): falling lowpass rumble + three metal hits + glass. */
  crash(): void {
    const v = SFX_V11;
    this.noise('lowpass', v.CRASH_NOISE_F[0], v.CRASH_NOISE_F[1], 0.7, 0, v.CRASH_NOISE_TIME, v.CRASH_NOISE_GAIN);
    v.CRASH_METAL_F.forEach((f, i) => this.tone('square', f, f, v.CRASH_METAL_T[i], v.CRASH_METAL_TIME, v.CRASH_METAL_GAIN));
    this.noise('highpass', v.CRASH_GLASS_F, v.CRASH_GLASS_F, 0.7, 0, v.CRASH_GLASS_TIME, v.CRASH_GLASS_GAIN);
  }

  /**
   * Course-out (v1.1): falling whistle, then a distant crash (the breach wall hit comes from `contact`).
   * v1.3 gap fall: a falling wind sweep on top, the crash a little later (SPEC 13.7).
   */
  courseOut(gap = false): void {
    const v = SFX_V11;
    this.tone('sine', v.COURSE_OUT_WHISTLE_F[0], v.COURSE_OUT_WHISTLE_F[1], 0, v.COURSE_OUT_WHISTLE_TIME, v.COURSE_OUT_WHISTLE_GAIN);
    if (gap) this.noise('bandpass', v.GAP_FALL_WIND_F[0], v.GAP_FALL_WIND_F[1], 0.8, 0, v.GAP_FALL_WIND_TIME, v.GAP_FALL_WIND_GAIN);
    const delay = gap ? v.GAP_FALL_THUD_DELAY : v.COURSE_OUT_THUD_DELAY;
    this.noise('lowpass', v.COURSE_OUT_THUD_F, v.COURSE_OUT_THUD_F, 0.7, delay, v.COURSE_OUT_THUD_TIME, v.COURSE_OUT_THUD_GAIN);
  }

  /** Wall near-pin award (v1.1): "kin" (sine pair) + the near-miss ding (shared combo pitch). */
  pinAward(combo: number): void {
    const v = SFX_V11;
    for (const f of v.PIN_KIN_F) this.tone('sine', f, f, 0, v.PIN_KIN_TIME, v.PIN_KIN_GAIN);
    this.ding(combo);
  }

  /** Take-off (v1.1): rising whoosh. */
  takeoff(): void {
    const v = SFX_V11;
    this.noise('bandpass', v.TAKEOFF_F[0], v.TAKEOFF_F[1], 1.5, 0, v.TAKEOFF_TIME, v.TAKEOFF_GAIN);
  }

  /**
   * Landing (v1.1): thump by severity + a short noise; a clean landing adds the sparkle. v1.3: heavier with
   * sev — a lower thump and a sub-thump for hard (big-jump) landings (SPEC 13.7).
   */
  land(sev: number, clean: boolean): void {
    const v = SFX_V11;
    const f0 = v.LAND_THUMP_F[0] - v.LAND_THUMP_DROP_SEV * Math.min(1, sev);
    this.tone('sine', f0, v.LAND_THUMP_F[1], 0, v.LAND_THUMP_TIME, v.LAND_THUMP_GAIN + v.LAND_THUMP_GAIN_SEV * sev);
    if (sev >= v.LAND_SUB_FROM) this.tone('sine', v.LAND_SUB_F[0], v.LAND_SUB_F[1], 0, v.LAND_SUB_TIME, v.LAND_SUB_GAIN * Math.min(1, sev));
    this.noise('lowpass', v.LAND_NOISE_F, v.LAND_NOISE_F, 0.7, 0, v.LAND_NOISE_TIME, v.LAND_NOISE_GAIN);
    if (clean) this.sparkle();
  }

  wrongWay(): void {
    const s = SFX;
    for (const t of [0, s.WRONG_GAP]) this.tone('square', s.WRONG_F, s.WRONG_F, t, s.WRONG_TIME, s.WRONG_GAIN, this.a.uiBus);
  }

  /** Bosozoku spotted (v1.1): triangle 1319 → 1047 Hz, twice. */
  bosoWarn(): void {
    const v = SFX_V11;
    const n = v.BOSO_WARN_F.length;
    for (let r = 0; r < v.BOSO_WARN_REPEAT; r++) {
      v.BOSO_WARN_F.forEach((f, i) => this.tone('triangle', f, f, (r * n + i) * v.BOSO_WARN_NOTE, v.BOSO_WARN_NOTE, v.BOSO_WARN_GAIN, this.a.uiBus));
    }
  }

  /** Bosozoku horn melody (v1.1): 5 square notes, chromatic up (even n) or down (odd n); k = distance gain 0..1. */
  bosoHorn(n: number, k: number): void {
    const v = SFX_V11;
    bosoHornNotes(n).forEach((f, i) => this.tone('square', f, f, i * v.BOSO_HORN_NOTE, v.BOSO_HORN_NOTE, v.BOSO_HORN_GAIN * k));
  }
}

/** Frequencies of the n-th bosozoku horn: chromatic steps upward for even n, downward for odd n. */
export function bosoHornNotes(n: number): number[] {
  const v = SFX_V11;
  const steps = n % 2 === 0 ? v.BOSO_HORN_STEPS : [...v.BOSO_HORN_STEPS].reverse();
  return steps.map((semi) => v.BOSO_HORN_F * Math.pow(2, semi / 12));
}

/** Seconds from the n-th bosozoku horn to the next: in BOSO_HORN_GAP, a fixed hash of n (deterministic). */
export function bosoHornGap(n: number): number {
  const [a, b] = SFX_V11.BOSO_HORN_GAP;
  const h = Math.sin((n + 1) * 12.9898) * 43758.5453;
  return a + (b - a) * (h - Math.floor(h));
}

/** Ding frequency for a near-miss combo: 1568·2^((combo − 1)/12), capped at +7 semitones. */
export function nearMissDingFreq(combo: number): number {
  const semi = Math.min(SFX.NEAR_DING_MAX_SEMI, Math.max(0, combo - 1));
  return SFX.NEAR_DING_F * Math.pow(2, semi / 12);
}
