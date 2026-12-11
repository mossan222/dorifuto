// Grade-separated crossings (SPEC 2.5 / 2.8-5b): the skyline 360° loop passes over its own approach.
// The windowed projection keeps the tracker on the right level, and decksCovering finds the other deck
// (pillars / lamps use it so they never pierce a deck).
import { describe, expect, it } from 'vitest';
import { TRACK } from '../src/config/track';
import { getCourseById } from '../src/courses';
import { findHairpins } from '../src/gameplay/CourseRules';
import { decksCovering, type DeckCover } from '../src/physics/track/Stacking';
import { Track } from '../src/physics/track/Track';
import { TrackTracker } from '../src/physics/track/TrackTracker';

const skyline = getCourseById('skyline')!;
const t = Track.fromSource(skyline);
const loop = findHairpins(skyline)[1];

/** Approach / loop s of the crossing (closest pair in plan view). */
function crossing(): { a: number; b: number } {
  let best = { h: Infinity, a: 0, b: 0 };
  for (let a = loop.sStart - 120; a < loop.sStart; a += 0.5) {
    for (let b = loop.sEnd - 135; b < loop.sEnd; b += 0.5) {
      const pa = t.toWorld(a, 0, { x: 0, y: 0, z: 0 });
      const pb = t.toWorld(b, 0, { x: 0, y: 0, z: 0 });
      const h = Math.hypot(pa.x - pb.x, pa.z - pb.z);
      if (h < best.h) best = { h, a, b };
    }
  }
  return best;
}

describe('grade-separated crossing (skyline loop)', () => {
  const cx = crossing();

  it('the tracker stays on its own level through the crossing (both levels, all lanes)', () => {
    const tr = new TrackTracker(t);
    const w = { x: 0, y: 0, z: 0 };
    for (const d of [-7, -2, 0, 3, 7]) {
      for (const [from, to] of [
        [cx.a - 60, cx.a + 60],
        [cx.b - 60, cx.b + 60],
      ]) {
        tr.reset(from, d);
        for (let s = from; s <= to; s += 0.6) {
          t.toWorld(s, d, w);
          tr.update(w.x, w.z);
          expect(Math.abs(tr.s - s)).toBeLessThan(1e-3);
          expect(Math.abs(tr.d - d)).toBeLessThan(1e-3);
        }
        expect(tr.sU).toBeCloseTo(to, 0);
      }
    }
  });

  it('decksCovering finds the loop above the approach and the approach below the loop', () => {
    const out: DeckCover[] = [];
    const pa = t.toWorld(cx.a, 0, { x: 0, y: 0, z: 0 });
    expect(decksCovering(t, pa.x, pa.z, cx.a, out)).toBe(1);
    expect(Math.abs(out[0].s - cx.b)).toBeLessThan(3);
    expect(out[0].y - pa.y).toBeGreaterThanOrEqual(TRACK.CROSS_CLEARANCE);
    const pb = t.toWorld(cx.b, 0, { x: 0, y: 0, z: 0 });
    expect(decksCovering(t, pb.x, pb.z, cx.b, out)).toBe(1);
    expect(Math.abs(out[0].s - cx.a)).toBeLessThan(3);
    expect(pb.y - out[0].y).toBeGreaterThanOrEqual(TRACK.CROSS_CLEARANCE);
  });

  it('decksCovering finds nothing elsewhere (own deck ignored, hairpin legs are far apart)', () => {
    const out: DeckCover[] = [];
    const w = { x: 0, y: 0, z: 0 };
    let hits = 0;
    for (let s = 5; s < t.length - 5; s += 16) {
      t.toWorld(s, 0, w);
      if (decksCovering(t, w.x, w.z, s, out) > 0) {
        hits++;
        const nearCrossing = Math.abs(s - cx.a) < 40 || Math.abs(s - cx.b) < 40;
        expect(nearCrossing, `s ${s}`).toBe(true);
      }
    }
    expect(hits).toBeGreaterThan(0);
  });

  it('bayside / midtown have no deck over any other deck', () => {
    for (const id of ['bayside', 'midtown']) {
      const tr = Track.fromSource(getCourseById(id)!);
      const out: DeckCover[] = [];
      const w = { x: 0, y: 0, z: 0 };
      for (let s = 0; s < tr.length; s += 8) {
        tr.toWorld(s, 0, w);
        expect(decksCovering(tr, w.x, w.z, s, out), `${id} s ${s}`).toBe(0);
      }
    }
  });
});

describe('scenery at the crossing (pillars / lamps, SPEC 8.5)', () => {
  it('no pillar of the upper deck stands on the lower deck (denser spacing forces a skip)', async () => {
    const { otherDeck, pillarStations } = await import('../src/render/builders/StackedLayout');
    const w = { x: 0, y: 0, z: 0 };
    for (const spacing of [32, 16, 8]) {
      const all = Math.floor((t.length - 1 - spacing / 2) / spacing) + 1;
      const list = pillarStations(t, spacing);
      for (const s of list) {
        t.toWorld(s, 0, w);
        expect(otherDeck(t, w.x, w.z, s, w.y, 'below', 2.2), `s ${s}`).toBe(false);
      }
      if (spacing < 32) expect(list.length).toBeLessThan(all);
    }
    // a pillar on the lower (approach) deck under the loop is fine: nothing below it
    const cx = crossing();
    t.toWorld(cx.a, 0, w);
    expect(otherDeck(t, w.x, w.z, cx.a, w.y, 'below', 2.2)).toBe(false);
    expect(otherDeck(t, w.x, w.z, cx.a, w.y, 'above', 2.2)).toBe(true);
  });

  it('no lamp of the lower deck under the loop deck', async () => {
    const { lampPlacements } = await import('../src/render/builders/HighwayProps');
    const { otherDeck } = await import('../src/render/builders/StackedLayout');
    const lamps = lampPlacements(t);
    const cx = crossing();
    const pa = t.toWorld(cx.a, 0, { x: 0, y: 0, z: 0 });
    for (const l of lamps) {
      // lamps near the crossing on the approach would be under the loop deck
      if (Math.hypot(l.x - pa.x, l.z - pa.z) < 30) expect(otherDeck(t, l.x, l.z, cx.a, l.y ?? 0, 'above', 2.5)).toBe(false);
    }
    expect(lamps.length).toBeGreaterThan(100);
  });
});
