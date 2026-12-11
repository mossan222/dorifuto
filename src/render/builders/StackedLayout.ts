// Scenery at grade-separated crossings (SPEC 2.8-5b / 8.5): a pillar of the upper deck must not
// stand on the lower deck, and a lamp of the lower deck must not pierce the upper one. Pure TS.
import { HIGHWAY_CITY } from '../../config/highwayCity';
import { decksCovering, type DeckCover } from '../../physics/track/Stacking';
import type { Track } from '../../physics/track/Track';

const covers: DeckCover[] = [];
const tmp = { x: 0, y: 0, z: 0 };

/** Another track part's deck covers (x, z) below / above height y (footprint grown by `margin`). */
export function otherDeck(track: Track, x: number, z: number, s: number, y: number, where: 'below' | 'above', margin: number): boolean {
  const n = decksCovering(track, x, z, s, covers, margin);
  for (let i = 0; i < n; i++) if (where === 'below' ? covers[i].y < y : covers[i].y > y) return true;
  return false;
}

/**
 * Pillar stations every PILLAR_SPACING (deck centre), without the ones that would stand on a lower
 * deck (the span simply gets longer there).
 */
export function pillarStations(track: Track, spacing = HIGHWAY_CITY.PILLAR_SPACING): number[] {
  const out: number[] = [];
  const margin = HIGHWAY_CITY.PILLAR_WIDTH / 2 + 1;
  for (let s = spacing / 2; s < track.length - 1; s += spacing) {
    track.toWorld(s, 0, tmp);
    if (!otherDeck(track, tmp.x, tmp.z, s, tmp.y, 'below', margin)) out.push(s);
  }
  return out;
}
