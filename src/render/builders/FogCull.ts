// Fog culling (SPEC 10.4, TASKS 4-11): city chunks lying wholly beyond the fog's far end are drawn in
// pure fog colour (= the horizon of the sky dome), so hiding them changes nothing on screen. three.js
// fog uses the view depth (−z in camera space), and every point of a bounding sphere is at least
// (centre depth − radius) deep, so that is the test. Pure math + a small list of objects.

export interface Sphere {
  x: number;
  y: number;
  z: number;
  r: number;
}

/**
 * True when the sphere is entirely deeper than `fogFar` along the view direction (dx, dy, dz: unit
 * vector) from the camera at (px, py, pz).
 */
export function beyondFog(s: Sphere, px: number, py: number, pz: number, dx: number, dy: number, dz: number, fogFar: number): boolean {
  const depth = (s.x - px) * dx + (s.y - py) * dy + (s.z - pz) * dz;
  return depth - s.r > fogFar;
}

/** Objects with a precomputed world bounding sphere, hidden while beyond the fog. */
export class FogCuller<T extends { visible: boolean }> {
  private readonly items: { obj: T; s: Sphere }[] = [];

  add(obj: T, s: Sphere): void {
    this.items.push({ obj, s });
  }

  get count(): number {
    return this.items.length;
  }

  /** Returns the number of hidden objects. */
  update(px: number, py: number, pz: number, dx: number, dy: number, dz: number, fogFar: number): number {
    let hidden = 0;
    for (const it of this.items) {
      const off = beyondFog(it.s, px, py, pz, dx, dy, dz, fogFar);
      it.obj.visible = !off;
      if (off) hidden++;
    }
    return hidden;
  }
}
