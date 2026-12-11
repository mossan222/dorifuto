import { describe, expect, it } from 'vitest';
import { EventBus, type GameEventName } from '../src/core/EventBus';

describe('EventBus (SPEC 1.5)', () => {
  it('delivers typed payloads to listeners of that event only, in subscription order', () => {
    const bus = new EventBus();
    const got: string[] = [];
    bus.on('driftStart', (e) => got.push(`a${e.dir}`));
    bus.on('driftStart', (e) => got.push(`b${e.dir}`));
    bus.on('goal', () => got.push('goal'));
    bus.emit('driftStart', { dir: -1 });
    expect(got).toEqual(['a-1', 'b-1']);
  });

  it('unsubscribes via off() and via the returned function', () => {
    const bus = new EventBus();
    let n = 0;
    const fn = () => n++;
    const un = bus.on('retry', fn);
    bus.emit('retry', {});
    un();
    bus.emit('retry', {});
    bus.on('countdown', fn);
    bus.off('countdown', fn);
    bus.emit('countdown', { n: 3 });
    expect(n).toBe(1);
  });

  it('onAny sees every event with its name (debug log)', () => {
    const bus = new EventBus();
    const names: GameEventName[] = [];
    const un = bus.onAny((name) => names.push(name));
    bus.emit('countdown', { n: 0 });
    bus.emit('scrape', { on: true, side: 1 });
    un();
    bus.emit('retry', {});
    expect(names).toEqual(['countdown', 'scrape']);
  });
});
