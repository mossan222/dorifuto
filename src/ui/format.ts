// Number formatting for HUD / result (SPEC 5.3). Pure functions (unit-tested).

const MINUS = '−';

/** `M:SS.cc`, hundredths truncated (via integer ms so 35.12 never shows as 35.11). */
export function fmtTime(s: number): string {
  const ms = Math.max(0, Math.round(s * 1000));
  const cs = Math.floor(ms / 10);
  const m = Math.floor(cs / 6000);
  const sec = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${m}:${String(sec).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

/** Signed difference rounded to 0.01 s: `−0.24` / `+0.18` / `±0.00` (≥ 60 s: `+1:02.30`). */
export function fmtDelta(s: number): string {
  const cs = Math.round(Math.round(Math.abs(s) * 1000) / 10);
  if (cs === 0) return '±0.00';
  const sign = s < 0 ? MINUS : '+';
  if (cs < 6000) return `${sign}${Math.floor(cs / 100)}.${String(cs % 100).padStart(2, '0')}`;
  return `${sign}${fmtTime(cs / 100)}`;
}

/** Delta colour class: good (faster) / bad (slower) / even. */
export function deltaClass(s: number): 'good' | 'bad' | 'even' {
  const cs = Math.round(Math.round(Math.abs(s) * 1000) / 10);
  return cs === 0 ? 'even' : s < 0 ? 'good' : 'bad';
}

/** km/h integer from m/s. */
export function fmtKmh(mps: number): string {
  return String(Math.round(Math.abs(mps) * 3.6));
}
