// Game sound front-end (SPEC 7): engine + loops + one-shots on one AudioEngine. Subscribes to the
// EventBus and follows the read-only game state once per frame. Retry silences every loop; a crash
// (v1.1) fades the engine and the loops out and keeps them silent until the retry.
import { SFX_V11 } from '../config/audio';
import type { EventBus } from '../core/EventBus';
import { AudioEngine } from './AudioEngine';
import { EngineSound } from './EngineSound';
import { LoopSounds, type LoopState } from './LoopSounds';
import { Sfx } from './Sfx';

export interface AudioFrame extends LoopState {
  throttle: number;
  /** READY: free revs instead of the gearbox. */
  revving: boolean;
  /** TimeFx scale (FINISH slow-mo < 1). */
  timeScale: number;
  /** In the air: the engine spins up (SPEC 7.2 v1.1). */
  airborne: boolean;
}

export class GameAudio {
  readonly engine: AudioEngine;
  readonly engineSound: EngineSound;
  readonly loops: LoopSounds;
  readonly sfx: Sfx;
  private slow = false;
  /** Crashed: engine and loops stay silent until the retry. */
  private wrecked = false;

  constructor(bus: EventBus) {
    this.engine = new AudioEngine();
    this.engineSound = new EngineSound(this.engine);
    this.loops = new LoopSounds(this.engine);
    this.sfx = new Sfx(this.engine);
    this.sfx.subscribe(bus);
    bus.on('retry', () => this.reset());
    const wreck = () => {
      this.wrecked = true;
      this.loops.silence(SFX_V11.CRASH_SILENCE_TAU);
      this.engineSound.silence(SFX_V11.CRASH_SILENCE_TAU);
    };
    bus.on('crash', wreck);
    bus.on('courseOut', wreck); // v1.1: the car is gone (SPEC 11.3)
  }

  /** Create if Web Audio is available (null otherwise: the game runs silent). */
  static tryCreate(bus: EventBus): GameAudio | null {
    try {
      if (typeof window === 'undefined' || !(window.AudioContext ?? (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext)) {
        return null;
      }
      return new GameAudio(bus);
    } catch {
      return null;
    }
  }

  reset(): void {
    this.wrecked = false;
    this.engine.voices.stopAll();
    this.engine.gate.reset();
    this.loops.silence();
    this.engineSound.silence();
  }

  update(f: AudioFrame): void {
    if (!this.engine.running) return;
    const slow = f.timeScale < 0.999;
    if (slow !== this.slow) {
      this.slow = slow;
      this.engine.setSlow(slow);
    }
    if (this.wrecked) return;
    this.engineSound.update(f.speed, f.throttle, f.boostEnv, f.revving, Math.sqrt(Math.max(0, f.timeScale)), f.airborne ? SFX_V11.AIR_RPM : 0);
    this.loops.update(f);
  }
}
