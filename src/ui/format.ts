// Number formatting for HUD / result (SPEC 7.1).

/** <1000 mm → "12.3 mm", otherwise "1.23 m". */
export function fmtMm(mm: number): string {
  return mm < 1000 ? `${mm.toFixed(1)} mm` : `${(mm / 1000).toFixed(2)} m`;
}

export function fmtSignedMm(mm: number): string {
  return `${mm > -0.05 ? '+' : '-'}${fmtMm(Math.abs(mm))}`;
}

export function fmtTime(s: number): string {
  return s.toFixed(2).padStart(5, '0');
}

export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}
