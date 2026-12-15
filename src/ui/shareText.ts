// SNS share of a result: the post text, the share URLs and X's weighted length. Pure (unit-tested).
import { MODE } from '../config/mode';
import { SHARE } from '../config/share';
import type { GameMode } from '../gameplay/GameMode';
import type { RunStats } from '../gameplay/RunSession';
import { MEDAL_LABEL } from './dom';
import { fmtKmh, fmtTime } from './format';

/** What a share shows: the result screen's run plus the online rank / player name when known. */
export interface ShareResult {
  courseName: string;
  mode?: GameMode;
  timeS: number;
  dnf: boolean;
  newRecord: boolean;
  medal: 'gold' | 'silver' | 'bronze' | null;
  stats: RunStats | null;
  /** Online rank label (`24` / `1000+`), null = unknown / offline. */
  rank?: string | null;
  playerName?: string | null;
}

/** `24` → `オンライン 24位`, `1000+` → `オンライン 1000位以下`. */
export function rankText(rank: string): string {
  return rank.endsWith('+') ? `オンライン ${rank.slice(0, -1)}位以下` : `オンライン ${rank}位`;
}

/**
 * The secondary achievements, most important first (online rank, medal, drifts, top speed), at most `max`.
 * Shared by the post text and the share image.
 */
export function shareHighlights(r: ShareResult, max = 2): string[] {
  const out: string[] = [];
  if (!r.dnf && r.rank) out.push(rankText(r.rank));
  if (!r.dnf && r.medal) out.push(`${MEDAL_LABEL[r.medal]}メダル`);
  if (r.stats) {
    // zero counts are not achievements
    if (r.stats.driftCount > 0) out.push(`ドリフト ${r.stats.driftCount}回`);
    out.push(`最高速 ${fmtKmh(r.stats.maxSpeed)}km/h`);
    if (r.stats.nearMissCount > 0) out.push(`ニアミス ${r.stats.nearMissCount}回`);
  }
  return out.slice(0, max);
}

/** The post body (no URL / hashtags: the share targets append them). 3 lines, 3 emoji. */
export function buildShareText(r: ShareResult): string {
  const mode = r.mode ? `［${MODE.LABEL[r.mode]}］` : '';
  const head = r.dnf
    ? `💥 ${r.courseName}${mode}に挑戦…ゴールならず！`
    : `🏁 ${r.courseName}${mode}を ${fmtTime(r.timeS)} で走破！${r.newRecord ? '自己ベスト更新！' : ''}`;
  const hl = shareHighlights(r);
  const lines = [head];
  if (hl.length) lines.push(`🔥 ${hl.join('・')}`);
  lines.push(r.dnf ? 'あなたは完走できる？👇' : 'あなたもドリフトで走ってみよう👇');
  return lines.join('\n');
}

/** X compose URL (text, url and hashtags encoded). */
export function xIntentUrl(text: string, url: string = SHARE.SITE_URL, hashtags: readonly string[] = SHARE.HASHTAGS): string {
  const q = [`text=${encodeURIComponent(text)}`, `url=${encodeURIComponent(url)}`];
  if (hashtags.length) q.push(`hashtags=${encodeURIComponent(hashtags.join(','))}`);
  return `${SHARE.X_INTENT}?${q.join('&')}`;
}

/** LINE share URL. */
export function lineShareUrl(text: string, url: string = SHARE.SITE_URL): string {
  return `${SHARE.LINE_SHARE}?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
}

/** Text for the device share sheet (navigator.share): body, hashtags and the URL in one string. */
export function nativeShareText(text: string, url: string = SHARE.SITE_URL, hashtags: readonly string[] = SHARE.HASHTAGS): string {
  const tags = hashtags.map((h) => `#${h}`).join(' ');
  return [text, tags, url].filter(Boolean).join('\n');
}

/** X's weight of one code point: 1 for Latin / general punctuation ranges, 2 otherwise (CJK, emoji). */
function cpWeight(cp: number): number {
  return cp <= 0x10ff || (cp >= 0x2000 && cp <= 0x200d) || (cp >= 0x2010 && cp <= 0x201f) || (cp >= 0x2032 && cp <= 0x2037)
    ? 1
    : 2;
}

/** Weighted length of plain text (no URLs). Emoji count per code point (conservative). */
export function xWeight(s: string): number {
  let w = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0xfe0f || cp === 0x200d) continue; // variation selector / ZWJ
    w += cpWeight(cp);
  }
  return w;
}

/** Weight of the whole X post the intent builds: text + ` url` + ` #tag`…, the URL counted as X_URL_WEIGHT. */
export function xPostWeight(text: string, hashtags: readonly string[] = SHARE.HASHTAGS): number {
  const tags = hashtags.reduce((w, h) => w + 1 + xWeight(`#${h}`), 0);
  return xWeight(text) + 1 + SHARE.X_URL_WEIGHT + tags;
}

/** `2026/12/15` (local date). */
export function fmtShareDate(d: Date): string {
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}
