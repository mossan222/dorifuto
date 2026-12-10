import { describe, expect, it } from 'vitest';
import { CITY, generateCity, polygonsOverlap, rectPolygon } from '../src/render/builders/CityLayout';
import { stage01 } from '../src/stages/stage01';

describe('CityLayout', () => {
  const city = generateCity(stage01);

  it('is deterministic for a given seed', () => {
    expect(generateCity(stage01)).toEqual(city);
  });

  it('places buildings, sidewalks and props', () => {
    expect(city.buildings.length).toBeGreaterThan(20);
    expect(city.sidewalks.length).toBeGreaterThan(10);
    expect(city.trees.length).toBeGreaterThan(5);
    expect(city.lamps.length).toBeGreaterThan(2);
  });

  it('buildings never overlap roads (incl. sidewalks), spots or obstacles', () => {
    const blockers = [
      ...stage01.roads
        .filter((r) => r.kind !== 'crosswalk')
        .map((r) => rectPolygon({ x: r.x, z: r.z, w: r.width, l: r.length, heading: r.heading }, CITY.sidewalkWidth)),
      ...[stage01.spot, ...stage01.dummySpots].map((s) =>
        rectPolygon({ x: s.x, z: s.z, w: s.width, l: s.length, heading: s.heading }),
      ),
      ...stage01.obstacles.map((o) => rectPolygon({ x: o.x, z: o.z, w: o.width, l: o.length, heading: o.heading })),
    ];
    for (const b of city.buildings) {
      const poly = rectPolygon(b);
      for (const k of blockers) expect(polygonsOverlap(poly, k)).toBe(false);
    }
  });

  it('buildings do not overlap each other', () => {
    const polys = city.buildings.map((b) => rectPolygon(b));
    for (let i = 0; i < polys.length; i++)
      for (let j = i + 1; j < polys.length; j++) expect(polygonsOverlap(polys[i], polys[j])).toBe(false);
  });

  it('SAT overlap basics', () => {
    const a = rectPolygon({ x: 0, z: 0, w: 2, l: 2, heading: 0 });
    expect(polygonsOverlap(a, rectPolygon({ x: 1.5, z: 0, w: 2, l: 2, heading: 0.4 }))).toBe(true);
    expect(polygonsOverlap(a, rectPolygon({ x: 3, z: 0, w: 2, l: 2, heading: 0 }))).toBe(false);
    // diagonal near-miss that AABBs would report as overlapping
    expect(polygonsOverlap(a, rectPolygon({ x: 2.3, z: 2.3, w: 2, l: 2, heading: Math.PI / 4 }))).toBe(false);
  });
});
