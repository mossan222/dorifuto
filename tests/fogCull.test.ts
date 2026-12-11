// Fog culling of city chunks (SPEC 10.4, TASKS 4-11): only spheres wholly deeper than the fog's far end
// along the view direction are hidden.
import { describe, expect, it } from 'vitest';
import { beyondFog, FogCuller } from '../src/render/builders/FogCull';

describe('FogCull (TASKS 4-11)', () => {
  // camera at the origin looking along +z
  const look = [0, 0, 0, 0, 0, 1] as const;

  it('hides a sphere only when its nearest depth is past fogFar', () => {
    expect(beyondFog({ x: 0, y: 0, z: 800, r: 100 }, ...look, 650)).toBe(true); // nearest depth 700
    expect(beyondFog({ x: 0, y: 0, z: 700, r: 100 }, ...look, 650)).toBe(false); // nearest depth 600
  });

  it('uses the view depth, not the distance: far off to the side is still drawn when shallow', () => {
    // 900 m away but only 300 m deep (at the edge of a wide FOV): fog is depth based → visible
    expect(beyondFog({ x: 849, y: 0, z: 300, r: 10 }, ...look, 650)).toBe(false);
  });

  it('never hides what is behind or around the camera', () => {
    expect(beyondFog({ x: 0, y: 0, z: -900, r: 50 }, ...look, 650)).toBe(false);
    expect(beyondFog({ x: 0, y: 0, z: 0, r: 2000 }, ...look, 650)).toBe(false);
  });

  it('FogCuller toggles visibility and counts the hidden objects', () => {
    const a = { visible: true };
    const b = { visible: true };
    const c = new FogCuller<{ visible: boolean }>();
    c.add(a, { x: 0, y: 0, z: 100, r: 50 });
    c.add(b, { x: 0, y: 0, z: 1000, r: 50 });
    expect(c.update(...look, 650)).toBe(1);
    expect(a.visible).toBe(true);
    expect(b.visible).toBe(false);
    // turning around brings it back
    expect(c.update(0, 0, 0, 0, 0, -1, 650)).toBe(0);
    expect(b.visible).toBe(true);
  });
});
