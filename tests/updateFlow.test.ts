import { describe, expect, it } from 'vitest';
import { UpdateFlow, updateScreenOf } from '../src/pwa/UpdateFlow';

describe('UpdateFlow (SPEC 14.6)', () => {
  it('menu screens vs busy screens', () => {
    for (const s of ['title', 'courseSelect', 'result', 'lobby']) expect(updateScreenOf(s)).toBe('menu');
    for (const s of ['ready', 'playing', 'finish', 'wrecked', 'paused', null]) expect(updateScreenOf(s)).toBe('busy');
    expect(updateScreenOf('result', true)).toBe('busy'); // during a match
  });

  it('holds the toast while playing and shows it on a menu', () => {
    const f = new UpdateFlow();
    f.setScreen('busy');
    f.waiting('v0.2.1');
    expect(f.phase).toBe('available');
    expect(f.view).toBe('none');
    f.setScreen('menu');
    expect(f.view).toBe('toast');
    expect(f.nextVersion).toBe('v0.2.1');
    f.setScreen('busy');
    expect(f.view).toBe('none');
  });

  it('nothing to show without a waiting SW', () => {
    const f = new UpdateFlow();
    f.setScreen('menu');
    expect(f.view).toBe('none');
    expect(f.apply()).toBe(false);
  });

  it('toast collapses to a badge', () => {
    const f = new UpdateFlow();
    f.setScreen('menu');
    f.waiting();
    f.collapse();
    expect(f.view).toBe('badge');
    expect(f.phase).toBe('available');
  });

  it('"later" never shows the toast again this session, the badge stays', () => {
    const f = new UpdateFlow();
    f.setScreen('menu');
    f.waiting();
    f.later();
    expect(f.phase).toBe('deferred');
    expect(f.view).toBe('badge');
    f.setScreen('busy');
    f.setScreen('menu');
    f.waiting(); // another waiting notice does not bring it back
    expect(f.view).toBe('badge');
  });

  it('update → applying (from the toast or the badge), once', () => {
    const f = new UpdateFlow();
    f.setScreen('menu');
    f.waiting();
    expect(f.apply()).toBe(true);
    expect(f.phase).toBe('applying');
    expect(f.view).toBe('none');
    expect(f.apply()).toBe(false);
    const g = new UpdateFlow();
    g.waiting();
    g.later();
    expect(g.apply()).toBe(true);
  });

  it('match in progress holds the toast', () => {
    const f = new UpdateFlow();
    f.waiting();
    f.setScreen(updateScreenOf('playing', true));
    expect(f.view).toBe('none');
    f.setScreen(updateScreenOf('lobby'));
    expect(f.view).toBe('toast');
  });

  it('update checks at most every interval', () => {
    const f = new UpdateFlow(1000);
    expect(f.checkDue(0)).toBe(true);
    expect(f.checkDue(500)).toBe(false);
    expect(f.checkDue(1000)).toBe(true);
    expect(f.checkDue(1999)).toBe(false);
  });
});
