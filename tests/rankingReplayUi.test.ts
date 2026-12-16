// v1.9 ranking replays (docs/SPEC_RANKING_REPLAYS.md 3.4 / 3.6 / 4.1): the ▶ column states (old records grey,
// offline only from the cache), the row HTML (skin chip, 44 px ▶ cell), the REPLAY note / watermark of a
// ranking row (name, rank, time), the other player's skin, and the return hook (the ranking reopens only after
// close(), never after a state change).
import { describe, expect, it } from 'vitest';
import { RUNS } from '../src/config/online';
import { getSkin } from '../src/config/skins';
import { ReturnHook } from '../src/core/ReplayReturn';
import { isOnlineOrigin } from '../src/gameplay/ReplaySession';
import { playCell, rankRowHtml, rowPlayState, skinChipBg, watchFailIsFinal, watchFailText } from '../src/ui/rankingRows';
import { replayNote, watermarkInfo } from '../src/ui/watermark';

const ctx = { offline: false, cached: false, local: false, busy: false, failed: false };

describe('▶ state of a row', () => {
  it('stored run → play; old record (no rp) → grey; the own local run plays without one', () => {
    expect(rowPlayState({ hasRun: true }, ctx)).toBe('play');
    expect(rowPlayState({ hasRun: false }, ctx)).toBe('off');
    expect(rowPlayState({ hasRun: false }, { ...ctx, local: true })).toBe('play');
  });

  it('offline list: only runs already in memory play', () => {
    expect(rowPlayState({ hasRun: true }, { ...ctx, offline: true })).toBe('off');
    expect(rowPlayState({ hasRun: true }, { ...ctx, offline: true, cached: true })).toBe('play');
  });

  it('loading / failed flash win', () => {
    expect(rowPlayState({ hasRun: true }, { ...ctx, busy: true })).toBe('busy');
    expect(rowPlayState({ hasRun: true }, { ...ctx, failed: true })).toBe('err');
    expect(RUNS.ERROR_FLASH).toBeGreaterThan(0);
  });
});

describe('row HTML', () => {
  const row = { rank: '3', name: 'Ace<b>', timeMs: 62_345, at: new Date(2026, 11, 10).getTime(), me: false, skin: 'panda' as const };

  it('rank | chip | name | time | date | ▶ (escaped name, index for the click handler)', () => {
    const h = rankRowHtml(7, row, 'play');
    expect(h).toContain('data-row="7"');
    expect(h).toContain('data-i="7"');
    expect(h).toContain('Ace&lt;b&gt;');
    expect(h).not.toContain('Ace<b>');
    expect(h).toContain('1:02.34');
    expect(h).toContain('12/10');
    expect(h).toContain('class="rp-btn rp-play"');
    expect(h).toContain('aria-disabled="false"');
    expect(h).toContain(`background:${skinChipBg('panda')}`);
    // the ▶ is the last cell of the row
    expect(h.lastIndexOf('rp-btn')).toBeGreaterThan(h.indexOf('class="dt'));
  });

  it('an old record: grey · (disabled), no chip', () => {
    const h = rankRowHtml(2, { ...row, skin: null }, 'off');
    expect(h).toContain('class="rp-btn rp-off"');
    expect(h).toContain('aria-disabled="true"');
    expect(h).toContain('>·</span>');
    expect(h).toContain('class="sk none"');
  });

  it('cells per state; two-tone skins split the chip', () => {
    expect(playCell('play')).toEqual({ cls: 'rp-btn rp-play', html: '▶', disabled: false });
    expect(playCell('busy').html).toContain('ranking-spin');
    expect(playCell('err')).toMatchObject({ html: '!', disabled: true });
    expect(skinChipBg(null)).toBe('');
    expect(skinChipBg('default')).toBe(getSkin('default').colors.paint);
    expect(skinChipBg('panda')).toContain('linear-gradient');
  });

  it('failure texts; none / stale / broken grey the row for good', () => {
    expect(watchFailText('none', 'A')).toBe('この記録のリプレイはありません');
    expect(watchFailText('stale', 'A')).toBe('この記録のリプレイはありません');
    expect(watchFailText('broken', 'A')).toBe('リプレイデータを読み込めませんでした');
    expect(watchFailText('offline', 'A')).toContain('オフライン');
    expect(watchFailText('error', 'A')).toContain('A の走りを取得できませんでした');
    expect(watchFailIsFinal('none') && watchFailIsFinal('broken')).toBe(true);
    expect(watchFailIsFinal('offline') || watchFailIsFinal('error')).toBe(false);
  });
});

describe('replay of a ranking row: name / rank / time / skin', () => {
  it('REPLAY note: 🏁 3位 name time; rank 1 reads like the #1', () => {
    const base = { origin: 'rank' as const, timeMs: 62_345, outcome: 'goal' as const, name: 'ACE' };
    expect(replayNote({ ...base, rank: 3 }, true)).toBe('🏁 3位 ACE 1:02.34　位置記録モード（一般車なし）');
    expect(replayNote({ ...base, rank: 1 }, false)).toBe('👑 1ST ACE 1:02.34');
    // the older notes stay
    expect(replayNote({ origin: 'pb', timeMs: 62_345, outcome: 'goal' }, false)).toBe('PB 1:02.34');
    expect(replayNote({ origin: 'top', timeMs: 61_234, outcome: 'goal', name: 'X' }, true)).toBe('👑 1ST X 1:01.23　位置記録モード（一般車なし）');
    expect(replayNote({ origin: 'last', timeMs: null, outcome: 'crash' }, false)).toBe('今の走り CRASH');
  });

  it('watermark: COURSE · #3 name time (rank 1: 👑)', () => {
    expect(watermarkInfo('BAYSIDE HIGHWAY', { origin: 'rank', rank: 3, name: 'ACE', timeMs: 62_345, outcome: 'goal' })).toBe('BAYSIDE HIGHWAY  ·  #3 ACE 1:02.34');
    expect(watermarkInfo('BAYSIDE HIGHWAY', { origin: 'rank', rank: 1, name: 'ACE', timeMs: 62_345, outcome: 'goal' })).toBe('BAYSIDE HIGHWAY  ·  👑 ACE 1:02.34');
  });

  it("another player's run (top / rank) shows their skin, own runs the equipped one", () => {
    expect(isOnlineOrigin('rank')).toBe(true);
    expect(isOnlineOrigin('top')).toBe(true);
    expect(isOnlineOrigin('pb')).toBe(false);
    expect(isOnlineOrigin('last')).toBe(false);
  });
});

describe('return to the ranking after the replay', () => {
  it('close(): the armed callback runs once', () => {
    const h = new ReturnHook();
    let n = 0;
    h.arm(() => n++);
    expect(h.armed).toBe(true);
    h.take()?.();
    expect(n).toBe(1);
    expect(h.take()).toBeNull();
  });

  it('a state change (drop) forgets it; a replay without callback has none', () => {
    const h = new ReturnHook();
    let n = 0;
    h.arm(() => n++);
    h.drop();
    expect(h.take()).toBeNull();
    h.arm(null);
    expect(h.armed).toBe(false);
    expect(n).toBe(0);
  });
});
