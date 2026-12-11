// Grade-separated crossings (SPEC 2.8-5b): other parts of the same track whose deck lies above or
// below a point in plan view (a 360° JCT loop passing over its own approach). Pure TS.
// The physics never needs this — projection is a windowed search around the previous s (SPEC 2.5),
// so a deck 100+ m away along the track is never picked — but the course rules and the scenery
// (pillars must not pierce a lower deck, lamps must not pierce an upper one) do.
import { TRACK, type TrackConfig } from '../../config/track';
import { createTrackFrame, type Track } from './Track';

/** A deck of another track part covering a point. */
export interface DeckCover {
  s: number;
  d: number;
  /** Road surface height of that deck at (s, d). */
  y: number;
}

/** Half width of the deck footprint at s: the wider wall line + CROSS_LATERAL_MARGIN. */
export function footprintHalf(track: Track, s: number, cfg: TrackConfig = TRACK): number {
  return Math.max(track.wallRight(s), -track.wallLeft(s)) + cfg.CROSS_LATERAL_MARGIN;
}

const frame = createTrackFrame();

/**
 * Decks of track parts at least CROSS_MIN_ARC away from `sSelf` along the track whose footprint
 * (wall lines + `margin`) covers (x, z). Written to `out` (entries reused); returns the count.
 * Coarse scan over the samples, then a local projection per candidate run.
 */
export function decksCovering(
  track: Track,
  x: number,
  z: number,
  sSelf: number,
  out: DeckCover[],
  margin: number = TRACK.CROSS_LATERAL_MARGIN,
  cfg: TrackConfig = TRACK,
): number {
  const n = track.x.length;
  const reach = track.halfWidth + 2 * cfg.LANE_WIDTH + margin + 2 * track.ds;
  const reach2 = reach * reach;
  let count = 0;
  // closed tracks: start the scan outside any run so a run never wraps across the start
  let k0 = 0;
  if (track.closed) {
    while (k0 < n && (track.x[k0] - x) ** 2 + (track.z[k0] - z) ** 2 < reach2) k0++;
    if (k0 === n) k0 = 0;
  }
  let bestK = -1;
  let best = Infinity;
  const flush = () => {
    if (bestK < 0) return;
    const f = track.project(x, z, bestK * track.ds, frame);
    bestK = -1;
    best = Infinity;
    if (Math.abs(track.deltaS(f.s, sSelf)) < cfg.CROSS_MIN_ARC) return;
    if (f.d < track.wallLeft(f.s) - margin || f.d > track.wallRight(f.s) + margin) return;
    if (count >= out.length) out.push({ s: 0, d: 0, y: 0 });
    const c = out[count++];
    c.s = f.s;
    c.d = f.d;
    c.y = f.y - f.d * Math.sin(f.bank);
  };
  for (let i = 0; i < n; i++) {
    const k = (k0 + i) % n;
    const d2 = (track.x[k] - x) ** 2 + (track.z[k] - z) ** 2;
    const far = Math.abs(track.deltaS(k * track.ds, sSelf)) >= cfg.CROSS_MIN_ARC - reach;
    if (d2 < reach2 && far) {
      if (d2 < best) {
        best = d2;
        bestK = k;
      }
    } else flush();
  }
  flush();
  return count;
}
