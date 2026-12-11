// v1.1 bosozoku model (SPEC 11.4 演出): one vertex-coloured body + emissive parts, wing / mufflers / splitter.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BOSOZOKU_VIEW } from '../src/config/bosozoku';
import { TRAFFIC_TYPES } from '../src/config/traffic';
import { getBosozokuGeometries } from '../src/render/car/proceduralBosozoku';

const bbox = (g: THREE.BufferGeometry) => {
  g.computeBoundingBox();
  return g.boundingBox!;
};

describe('proceduralBosozoku', () => {
  const g = getBosozokuGeometries();
  const spec = TRAFFIC_TYPES.bosozoku;

  it('body is one vertex-coloured mesh with the wing above the roof and the mufflers behind the bumper', () => {
    expect(g.body.attributes.color).toBeDefined();
    const b = bbox(g.body);
    expect(b.max.y).toBeGreaterThan(BOSOZOKU_VIEW.WING_Y - 0.1); // big wing
    expect(b.max.x - b.min.x).toBeGreaterThanOrEqual(Math.max(spec.width, BOSOZOKU_VIEW.WING_SPAN) - 1e-6);
    expect(b.min.z).toBeLessThan(-spec.length / 2 - 0.3); // mufflers stick out behind
    expect(b.max.z).toBeGreaterThan(spec.length / 2); // front spoiler lip
  });

  it('underglow plate is NEON_SIZE just above the deck; four hazard lamps at the corners', () => {
    const n = bbox(g.neon);
    expect(n.max.x - n.min.x).toBeCloseTo(BOSOZOKU_VIEW.NEON_SIZE[0], 6);
    expect(n.max.z - n.min.z).toBeCloseTo(BOSOZOKU_VIEW.NEON_SIZE[1], 6);
    expect(n.max.y).toBeCloseTo(BOSOZOKU_VIEW.NEON_Y, 6);
    const h = bbox(g.hazard);
    expect(h.min.z).toBeLessThan(-spec.length / 2);
    expect(h.max.z).toBeGreaterThan(spec.length / 2);
    expect(g.hazard.attributes.position.count).toBe(4 * 36); // 4 non-indexed boxes
  });

  it('paints avoid the player red and the gang has 3 neon colours', () => {
    expect(BOSOZOKU_VIEW.PAINTS).toHaveLength(3);
    expect(BOSOZOKU_VIEW.NEON).toHaveLength(BOSOZOKU_VIEW.MAX);
    for (const p of BOSOZOKU_VIEW.PAINTS) {
      const c = new THREE.Color(p);
      expect(c.r > 0.5 && c.g < 0.3 && c.b < 0.3).toBe(false);
    }
  });
});
