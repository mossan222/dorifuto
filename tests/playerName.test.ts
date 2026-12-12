import { describe, expect, it } from 'vitest';
import { NAME } from '../src/config/online';
import { MemoryBackend } from '../src/online/backend/MemoryBackend';
import { OnlineService } from '../src/online/OnlineService';
import { OnlineStore } from '../src/online/OnlineStore';
import { defaultName, nameCooldownLeft, normalizeName, saveName } from '../src/online/PlayerName';

const okName = (raw: string) => {
  const r = normalizeName(raw);
  return r.ok ? r.name : `ERR:${r.error}`;
};

describe('normalizeName (SPEC 15.4)', () => {
  it('NFKC, trim, collapsed whitespace', () => {
    expect(okName('  ＤＲＩＦＴ　ｋｉｎｇ  ')).toBe('DRIFT king');
    expect(okName('a   b')).toBe('a b');
    expect(okName('ｶﾀｶﾅ')).toBe('カタカナ');
  });

  it('1..12 code points (surrogate pairs count once)', () => {
    expect(okName('')).toBe('ERR:empty');
    expect(okName('   ')).toBe('ERR:empty');
    expect(okName('a')).toBe('a');
    expect(okName('123456789012')).toBe('123456789012');
    expect(okName('1234567890123')).toBe('ERR:long');
    expect(okName('🚗'.repeat(12))).toBe('🚗'.repeat(12)); // 24 UTF-16 units, 12 code points
    expect(okName('𠮷'.repeat(13))).toBe('ERR:long');
  });

  it('forbidden characters, control characters, newlines', () => {
    for (const s of ['a<b', 'a>b', 'a"b', "a'b", 'a\\b', 'a\nb', 'a\tb', 'a\u0007b', 'a‮b']) {
      expect(okName(s)).toBe('ERR:chars');
    }
  });

  it('ZWJ emoji sequences are refused, single emoji are fine', () => {
    expect(okName('👨‍👩‍👧')).toBe('ERR:emoji');
    expect(okName('GO🔥')).toBe('GO🔥');
  });

  it('NG words: substring, case-insensitive, after NFKC', () => {
    expect(normalizeName('xxAdminxx', ['admin'])).toEqual({ ok: false, error: 'ng' });
    expect(normalizeName('ＡＤＭＩＮ', ['admin'])).toEqual({ ok: false, error: 'ng' });
    expect(normalizeName('fine', ['admin']).ok).toBe(true);
    expect(normalizeName('運営チーム').ok).toBe(false); // default list
  });

  it('default name DRIVER-#### is valid', () => {
    expect(defaultName(() => 0.0421)).toBe('DRIVER-0421');
    expect(defaultName(() => 0)).toBe('DRIVER-0000');
    expect(defaultName(() => 0.99999)).toBe('DRIVER-9999');
    expect(normalizeName(defaultName()).ok).toBe(true);
  });

  it('change cooldown (the first name has none)', () => {
    expect(nameCooldownLeft(false, 0, 1000)).toBe(0);
    expect(nameCooldownLeft(true, 1000, 1000 + NAME.NAME_CHANGE_COOLDOWN - 5000)).toBe(5000);
    expect(nameCooldownLeft(true, 1000, 1000 + NAME.NAME_CHANGE_COOLDOWN)).toBe(0);
  });
});

describe('saveName', () => {
  it('writes /v1/players and renames the own ranking entries', async () => {
    const b = new MemoryBackend({ uid: 'u1' });
    b.db.root = { v1: { lb: { bayside_v2: { survival: { u1: { name: 'old', timeMs: 50000, at: 1, appVersion: 'dev' } } } } } };
    const online = new OnlineService({ load: async () => b });
    const store = new OnlineStore(null);
    store.mutate((d) => (d.onlineBest.bayside_v2 = { survival: 50000 }));
    const r = await saveName(online, store, 'KAZE', ['bayside_v2'], 5000);
    expect(r.ok).toBe(true);
    const players = (b.db.root.v1 as Record<string, Record<string, { name: string; updatedAt: number }>>).players;
    expect(players.u1.name).toBe('KAZE');
    expect(typeof players.u1.updatedAt).toBe('number');
    const g = await b.get<{ name: string; timeMs: number }>('/v1/lb/bayside_v2/survival/u1');
    expect(g.ok && g.value).toMatchObject({ name: 'KAZE', timeMs: 50000 });
    expect(store.get().name).toBe('KAZE');
    expect(store.get().nameChangedAt).toBe(0); // first name: no cooldown
    await saveName(online, store, 'KAZE2', [], 9000);
    expect(store.get().nameChangedAt).toBe(9000);
  });

  it('keeps the name locally when offline', async () => {
    const b = new MemoryBackend({ uid: 'u1', connected: false });
    const online = new OnlineService({ load: async () => b, isNetworkOnline: () => false });
    const store = new OnlineStore(null);
    const r = await saveName(online, store, 'KAZE', []);
    expect(r).toEqual({ ok: false, reason: 'offline' });
    expect(store.get().name).toBe('KAZE');
  });
});
