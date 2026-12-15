// Touge prop catalogue (SPEC_TOUGE_COURSE 3.4): the placement (TougePropsLayout) and the shape are separate.
// Every kind has a procedural shape; set `glb` to an external model (e.g. Kenney Nature Kit, CC0) to use it
// instead: put the file under public/models/nature/ (with its License.txt) and write its id here, e.g.
//   glb: 'models/nature/tree_pineTallA'
// The model is preloaded with the city assets, merged into one geometry (material colours baked into vertex
// colours), grounded, centred and scaled to unit height; a missing / failed file falls back to procedural.

export type TougePropKind = 'cedar' | 'pine' | 'rock';

export interface TougePropDef {
  id: TougePropKind;
  /** Procedural fallback shape id (render/builders/TougeProps.ts). */
  procedural: TougePropKind;
  /** Optional GLB id (path from the site root without ".glb"); null = procedural only. */
  glb: string | null;
  /** Extra uniform scale on top of `height`. */
  scale: number;
  /** m: keep-out radius of the trunk / rock (placement spacing). */
  footprintR: number;
  /** m: height range (uniform random per instance). */
  height: readonly [number, number];
}

export const TOUGE_PROPS_CATALOG: Record<TougePropKind, TougePropDef> = {
  cedar: { id: 'cedar', procedural: 'cedar', glb: null, scale: 1, footprintR: 1.4, height: [9, 14] },
  pine: { id: 'pine', procedural: 'pine', glb: null, scale: 1, footprintR: 1.6, height: [7, 11] },
  rock: { id: 'rock', procedural: 'rock', glb: null, scale: 1, footprintR: 1.2, height: [0.8, 2.2] },
};

/** Every GLB the touge props use (preloaded before the first course; empty with the procedural default). */
export const TOUGE_MODEL_FILES: readonly string[] = Object.values(TOUGE_PROPS_CATALOG)
  .map((d) => d.glb)
  .filter((g): g is string => g !== null);
