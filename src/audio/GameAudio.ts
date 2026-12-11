// Game sound front-end (SPEC 7): engine + loops + one-shots on one AudioEngine. Subscribes to the
// EventBus and follows the read-only game state once per frame. Retry silences every loop.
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
}

export class GameAudio {
  readonly engine: AudioEngine;
  readonly engineSound: EngineSound;
  readonly loops: LoopSounds;
  readonly sfx: Sfx;
  private slow = false;

  constructor(bus: EventBus) {
    this.engine = new AudioEngine();
    this.engineSound = new EngineSound(this.engine);
    this.loops = new LoopSounds(this.engine);
    this.sfx = new Sfx(this.engine);
    this.sfx.subscribe(bus);
    bus.on('retry', () => this.reset());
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
    this.engineSound.update(f.speed, f.throttle, f.boostEnv, f.revving, Math.sqrt(Math.max(0, f.timeScale)));
    this.loops.update(f);
  }
}
