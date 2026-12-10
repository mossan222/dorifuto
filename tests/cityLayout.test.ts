import { describe, expect, it } from 'vitest';
import {
  CITY,
  generateCity,
  polygonsOverlap,
  rectPolygon,
  yawToward,
  type CityCatalog,
} from '../src/render/builders/CityLayout';
import { stage01 } from '../src/stages/stage01';

// stage01: one road along +Z at x = 0, 10 m wide → curb at |x| = 5, sidewalk to |x| = 8
const road = stage01.roads[0];
const HW = road.width / 2;
const FRONT_EDGE = HW + CITY.sidewalkWidth + CITY.buildingSetback;

const catalog: CityCatalog = {
  front: [
    { id: 'f1', w: 9, d: 10, h: 13 },
    { id: 'f2', w: 16, d: 10, h: 9 },
    { id: 'f3', w: 21, d: 13, h: 17 },
  ],
  back: [{ id: 'b1', w: 13.6, d: 13.6, h: 29 }],
  skyline: [{ id: 's1', w: 10, d: 10, h: 40 }],
};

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

  it('places traffic lights and warning signs at the crosswalk, facing along the road', () => {
    expect(city.trafficLights.length).toBe(2);
    expect(city.signs.length).toBe(2);
    for (const p of [...city.trafficLights, ...city.signs]) {
      // local +X points along ±Z (towards the approaching traffic)
      expect(Math.abs(Math.cos(p.rot))).toBeLessThan(1e-9);
    }
  });

  it('street furniture stands on the sidewalks and keeps clear of each other', () => {
    const items = [
      ...city.lamps,
      ...city.trafficLights,
      ...city.signs,
      ...city.trees,
      ...city.parasols,
      ...city.dumpsters,
      ...city.cones,
    ];
    expect(city.parasols.length).toBeGreaterThan(0);
    for (const p of items) {
      expect(Math.abs(p.x)).toBeGreaterThanOrEqual(HW);
      expect(Math.abs(p.x)).toBeLessThanOrEqual(HW + CITY.sidewalkWidth);
    }
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++)
        expect(Math.hypot(items[i].x - items[j].x, items[i].z - items[j].z)).toBeGreaterThanOrEqual(0.8);
  });

  it('SAT overlap basics', () => {
    const a = rectPolygon({ x: 0, z: 0, w: 2, l: 2, heading: 0 });
    expect(polygonsOverlap(a, rectPolygon({ x: 1.5, z: 0, w: 2, l: 2, heading: 0.4 }))).toBe(true);
    expect(polygonsOverlap(a, rectPolygon({ x: 3, z: 0, w: 2, l: 2, heading: 0 }))).toBe(false);
    // diagonal near-miss that AABBs would report as overlapping
    expect(polygonsOverlap(a, rectPolygon({ x: 2.3, z: 2.3, w: 2, l: 2, heading: Math.PI / 4 }))).toBe(false);
  });
});

describe('CityLayout with a model catalogue', () => {
  const city = generateCity(stage01, CITY, catalog);
  const all = [...catalog.front, ...catalog.back, ...catalog.skyline];
  const frontRow = city.buildings.filter((b) => Math.abs(Math.abs(b.x) - b.w / 2 - FRONT_EDGE) < 1e-9);

  it('sizes every lot to its model footprint', () => {
    for (const b of city.buildings) {
      const fp = all.find((f) => f.id === b.model);
      expect(fp).toBeDefined();
      expect(b.l).toBeCloseTo(fp!.w, 9);
      expect(b.w).toBeCloseTo(fp!.d, 9);
      expect(b.h).toBeCloseTo(fp!.h, 9);
    }
  });

  it('lines the front row up flush behind both sidewalks, fronts facing the road', () => {
    expect(frontRow.filter((b) => b.x > 0).length).toBeGreaterThan(3);
    expect(frontRow.filter((b) => b.x < 0).length).toBeGreaterThan(3);
    for (const b of frontRow) {
      expect(catalog.front.some((f) => f.id === b.model)).toBe(true);
      // local +X of `face` points from the lot towards the road centre line
      const fx = Math.cos(b.face);
      const fz = -Math.sin(b.face);
      expect(fx * (road.x - b.x)).toBeGreaterThan(0);
      expect(Math.abs(fz)).toBeLessThan(1e-9);
    }
    // no building reaches into the road or sidewalk
    for (const b of city.buildings.filter((b) => Math.abs(b.z - road.z) < road.length / 2)) {
      expect(Math.abs(b.x) - b.w / 2).toBeGreaterThanOrEqual(FRONT_EDGE - 1e-9);
    }
  });

  it('leaves no gaps along the street front (except where an obstacle/spot blocks it)', () => {
    for (const side of [-1, 1]) {
      const lots = frontRow.filter((b) => Math.sign(b.x) === side).sort((a, b) => a.z - b.z);
      for (let i = 1; i < lots.length; i++) {
        const gap = lots[i].z - lots[i].l / 2 - (lots[i - 1].z + lots[i - 1].l / 2);
        if (lots[i].z < 60) expect(gap).toBeCloseTo(CITY.buildingGap, 9);
      }
    }
  });

  it('buildings do not overlap each other or the blockers', () => {
    const polys = city.buildings.map((b) => rectPolygon(b));
    for (let i = 0; i < polys.length; i++)
      for (let j = i + 1; j < polys.length; j++) expect(polygonsOverlap(polys[i], polys[j])).toBe(false);
    const blockers = stage01.obstacles.map((o) =>
      rectPolygon({ x: o.x, z: o.z, w: o.width, l: o.length, heading: o.heading }),
    );
    for (const p of polys) for (const k of blockers) expect(polygonsOverlap(p, k)).toBe(false);
  });
});

describe('yawToward', () => {
  it('returns the rotation.y that points local +X along a direction', () => {
    for (const a of [0, 0.3, 1.2, 2.5, -2.0, Math.PI]) {
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const rot = yawToward(dx, dz);
      // Object3D rotation.y maps local +X to (cos rot, -sin rot)
      expect(Math.cos(rot)).toBeCloseTo(dx, 12);
      expect(-Math.sin(rot)).toBeCloseTo(dz, 12);
    }
  });
});
