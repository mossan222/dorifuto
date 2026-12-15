import { describe, expect, it } from 'vitest';
import { SHARE } from '../src/config/share';
import { COURSES } from '../src/courses';
import type { RunStats } from '../src/gameplay/RunSession';
import {
  buildShareText,
  fmtShareDate,
  lineShareUrl,
  nativeShareText,
  rankText,
  shareHighlights,
  xIntentUrl,
  xPostWeight,
  xWeight,
  type ShareResult,
} from '../src/ui/shareText';

const stats = (over: Partial<RunStats> = {}): RunStats => ({
  maxSpeed: 312 / 3.6,
  driftCount: 24,
  driftTime: 30,
  mtCount: [3, 2, 1],
  nearMissCount: 5,
  maxCombo: 3,
  gatesHit: 4,
  gatesTotal: 6,
  contactsTraffic: 0,
  contactsWall: 1,
  ...over,
});

const best: ShareResult = {
  courseName: 'SKYLINE JUNCTION',
  mode: 'survival',
  timeS: 83.45,
  dnf: false,
  newRecord: true,
  medal: 'gold',
  stats: stats(),
  rank: '1000+',
  playerName: 'ドリフト王になる男ＸＸ',
};

/** Plain length with the URL counted as 23 (the 140-character budget of the share prompt). */
const plainLength = (text: string) =>
  [...text].length + 1 + SHARE.X_URL_WEIGHT + SHARE.HASHTAGS.reduce((n, h) => n + 2 + h.length, 0);

describe('share text', () => {
  it('first line carries the time, course, mode and new record', () => {
    const t = buildShareText(best);
    const [l1, l2, l3] = t.split('\n');
    expect(l1).toBe('🏁 SKYLINE JUNCTION［SURVIVAL］を 1:23.45 で走破！自己ベスト更新！');
    expect(l2).toBe('🔥 オンライン 1000位以下・GOLDメダル');
    expect(l3).toBe('あなたもドリフトで走ってみよう👇');
  });

  it('highlights fall back to drifts / top speed', () => {
    const r: ShareResult = { ...best, rank: null, medal: null, newRecord: false };
    expect(shareHighlights(r)).toEqual(['ドリフト 24回', '最高速 312km/h']);
    expect(buildShareText(r).split('\n')[0]).toBe('🏁 SKYLINE JUNCTION［SURVIVAL］を 1:23.45 で走破！');
    expect(shareHighlights({ ...best, rank: '3' }, 3)).toEqual(['オンライン 3位', 'GOLDメダル', 'ドリフト 24回']);
    // zero counts are skipped
    const none: ShareResult = { ...r, stats: stats({ driftCount: 0 }) };
    expect(shareHighlights(none, 3)).toEqual(['最高速 312km/h', 'ニアミス 5回']);
    expect(shareHighlights({ ...none, stats: stats({ driftCount: 0, nearMissCount: 0 }) }, 3)).toEqual(['最高速 312km/h']);
  });

  it('DNF: no time, rank or medal', () => {
    const t = buildShareText({ ...best, dnf: true, newRecord: false });
    expect(t).toContain('💥 SKYLINE JUNCTION［SURVIVAL］に挑戦…ゴールならず！');
    expect(t).not.toContain('メダル');
    expect(t).not.toContain('オンライン');
    expect(t).toContain('ドリフト 24回');
  });

  it('fits X (weighted 280, URL = 23) and 140 characters for every course / mode / outcome', () => {
    const cases: ShareResult[] = [];
    // every registered course (SPEC_TOUGE_COURSE 4.3: MOONRIDGE PASS included)
    expect(COURSES.map((c) => c.name)).toContain('MOONRIDGE PASS');
    for (const courseName of COURSES.map((c) => c.name))
      for (const mode of ['timeattack', 'survival'] as const)
        for (const dnf of [false, true])
          cases.push({ ...best, courseName, mode, dnf, timeS: 599.99, stats: stats({ maxSpeed: 999 / 3.6, driftCount: 999 }) });
    for (const r of cases) {
      const t = buildShareText(r);
      expect(xPostWeight(t)).toBeLessThanOrEqual(SHARE.X_MAX_WEIGHT);
      expect(plainLength(t)).toBeLessThanOrEqual(140);
      expect([...t.matchAll(/\p{Extended_Pictographic}/gu)].length).toBeLessThanOrEqual(3);
    }
  });

  it('xWeight: Latin 1, CJK / emoji 2', () => {
    expect(xWeight('abc')).toBe(3);
    expect(xWeight('あい')).toBe(4);
    expect(xWeight('🏁')).toBe(2);
  });

  it('share URLs are encoded and point to the site', () => {
    const u = new URL(xIntentUrl('🏁 1:23.45 & #1\n次'));
    expect(u.origin + u.pathname).toBe(SHARE.X_INTENT);
    expect(u.searchParams.get('text')).toBe('🏁 1:23.45 & #1\n次');
    expect(u.searchParams.get('url')).toBe(SHARE.SITE_URL);
    expect(u.searchParams.get('hashtags')).toBe(SHARE.HASHTAGS.join(','));
    const l = new URL(lineShareUrl('a&b'));
    expect(l.searchParams.get('url')).toBe(SHARE.SITE_URL);
    expect(l.searchParams.get('text')).toBe('a&b');
    expect(SHARE.SITE_URL).toMatch(/^https:\/\/[^/]+\/$/);
  });

  it('native share text appends hashtags and URL', () => {
    expect(nativeShareText('本文')).toBe(`本文\n${SHARE.HASHTAGS.map((h) => `#${h}`).join(' ')}\n${SHARE.SITE_URL}`);
    expect(nativeShareText('本文', '', [])).toBe('本文');
  });

  it('rankText / fmtShareDate', () => {
    expect(rankText('24')).toBe('オンライン 24位');
    expect(rankText('1000+')).toBe('オンライン 1000位以下');
    expect(fmtShareDate(new Date(2026, 0, 5))).toBe('2026/01/05');
  });
});
