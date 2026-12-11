// Number formatting for HUD / result.

export function fmtTime(s: number): string {
  return s.toFixed(2).padStart(5, '0');
}

export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}
