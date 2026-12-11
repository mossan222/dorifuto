import { describe, expect, it } from 'vitest';
import { HIGHWAY_CITY } from '../src/config/highwayCity';
import { TRACK } from '../src/config/track';
import { COURSES } from '../src/courses';
import { Track } from '../src/physics/track/Track';
import { generateHighwayCity, type HighwayCityLayout } from '../src/render/builders/HighwayCityLayout';
import { pointRectDistance, polygonsOverlap, rectPolygon, type CityCatalog } from '../src/render/builders/layoutUtils';
import { MIDTOWN_SOURCE } from './fixtures';

const CATALOG: CityCatalog = {
  front: [
    { id: 'commercial/building-a', w: 14, d: 16, h: 20 },
    { id: 'commercial/building-b', w: 20, d: 12, h: 12 },
    { id: 'commercial/building-c', w: 9, d: 18, h: 31 },
  ],
  back: [{ id: 'commercial/building-skyscraper-a', w: 13, d: 13, h: 45 }],
  skyline: [{ id: 'commercial/low-detail-building-a', w: 30, d: 28, h: 60 }],
};

function minLineDistance(track: Track, b: Parameters<typeof pointRectDistance>[2]): number {
  let m = Infinity;
  for (let k = 0; k < track.x.length; k++) m = Math.min(m, pointRectDistance(track.x[k], track.z[k], b));
  return m;
}

function check(name: string, track: Track, layout: HighwayCityLayout): void {
  describe(name, () => {
    it('produces all three rows', () => {
      for (const row of ['front', 'back', 'skyline'] as const) {
        expect(layout.buildings.filter((b) => b.row === row).length).toBeGreaterThan(10);
      }
    });

    it('no two buildings overlap', () => {
      const polys = layout.buildings.map((b) => rectPolygon(b));
      for (let i = 0; i < polys.length; i++) {
        for (let j = i + 1; j < polys.length; j++) {
          const a = layout.buildings[i];
          const b = layout.buildings[j];
          if (Math.hypot(a.x - b.x, a.z - b.z) > (Math.hypot(a.w, a.l) + Math.hypot(b.w, b.l)) / 2) continue;
          expect(polygonsOverlap(polys[i], polys[j])).toBe(false);
        }
      }
    });

    it('buildings stay outside the corridor (CORRIDOR_HALF from every sample); skyline ≥ SKYLINE_MIN_DIST', () => {
      for (const b of layout.buildings) {
        const lim = b.row === 'skyline' ? HIGHWAY_CITY.SKYLINE_MIN_DIST : HIGHWAY_CITY.CORRIDOR_HALF;
        expect(minLineDistance(track, b)).toBeGreaterThanOrEqual(lim);
      }
    });

    it('chunk numbers are valid and match s', () => {
      expect(layout.chunkCount).toBe(Math.ceil(track.length / TRACK.CHUNK_LENGTH));
      for (const b of layout.buildings) {
        expect(Number.isInteger(b.chunk)).toBe(true);
        expect(b.chunk).toBeGreaterThanOrEqual(0);
        expect(b.chunk).toBeLessThan(layout.chunkCount);
        expect(b.chunk).toBe(Math.min(layout.chunkCount - 1, Math.floor(b.s / TRACK.CHUNK_LENGTH)));
      }
    });
  });
}

for (const c of COURSES) {
  const track = Track.fromSource(c);
  const layout = generateHighwayCity(track, c.scenery, CATALOG);
  check(`HighwayCityLayout ${c.id}`, track, layout);

  it(`${c.id}: deterministic for the same seed, different for another`, () => {
    const again = generateHighwayCity(track, c.scenery, CATALOG);
    expect(again).toEqual(layout);
    const other = generateHighwayCity(track, { ...c.scenery, seed: c.scenery.seed + 1 }, CATALOG);
    expect(other).not.toEqual(layout);
  });

  it(`${c.id}: front-row lots use catalogue models and face the street`, () => {
    for (const b of layout.buildings.filter((x) => x.row === 'front')) {
      expect(b.model).toBeDefined();
      const p = track.sampleAt(b.s, { x: 0, y: 0, z: 0, psi: 0, kappa: 0, grade: 0, bank: 0 });
      // +X of rotation.y = face points from the building toward the centre line
      const fx = Math.cos(b.face);
      const fz = -Math.sin(b.face);
      expect((p.x - b.x) * fx + (p.z - b.z) * fz).toBeGreaterThan(0);
    }
  });
}

// closed loop + procedural fallback sizes (no GLB catalogue)
{
  const track = Track.fromSource(MIDTOWN_SOURCE);
  const layout = generateHighwayCity(track, { seed: 22, frontDensity: 1 }, null);
  check('HighwayCityLayout midtown loop (fallback sizes)', track, layout);
  it('fallback lots carry no model id', () => {
    expect(layout.buildings.every((b) => b.model === undefined)).toBe(true);
  });
}
