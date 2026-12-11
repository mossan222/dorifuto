// City GLB catalogue: Kenney "City Kit Commercial" / "City Kit Roads" (CC0) under public/models/city/.
// Only files that exist there are listed (ids are paths without ".glb").
// Model-local axes measured from the files: building storefronts face -Z, lamp arms point -Z.
// `faceYaw` turns that axis onto local +X, which is the facing convention of the layouts
// (`rot` / `face` = rotation.y that points local +X at the target).

export const CITY_ASSET_ROOT = 'models/city/';

const FACE_NEG_Z = -Math.PI / 2;

export interface ModelSetDef {
  files: readonly string[];
  /** Uniform scale (model units → m). Alternative to `height`. */
  scale?: number;
  /** Target bounding-box height in m; the uniform scale is derived from it. */
  height?: number;
  faceYaw: number;
  /** 'center': bbox centred on XZ (buildings) / 'origin': keep the model pivot, e.g. a pole base. */
  anchor: 'center' | 'origin';
}

const series = (prefix: string, letters: string) => [...letters].map((c) => `${prefix}${c}`);

export const CITY_MODELS = {
  /** Street-front row: storefront buildings, ~9–23 m frontage, 9–31 m tall. */
  front: { files: series('commercial/building-', 'abcdefghijklmn'), scale: 10, faceYaw: FACE_NEG_Z, anchor: 'center' },
  /** Second row: towers behind the street front (13 m wide, 29–55 m tall). */
  back: { files: series('commercial/building-skyscraper-', 'abcde'), scale: 10, faceYaw: FACE_NEG_Z, anchor: 'center' },
  /** Background skyline scatter (very low poly). */
  skyline: { files: series('commercial/low-detail-building-', 'abcdefghijklmn'), scale: 20, faceYaw: FACE_NEG_Z, anchor: 'center' },
  /** Highway lamps on the parapets (SPEC 8.5), alternating the two styles. */
  highwayLamp: { files: ['roads/light-curved', 'roads/light-square'], height: 6.5, faceYaw: FACE_NEG_Z, anchor: 'origin' },
} satisfies Record<string, ModelSetDef>;

export type CityModelSet = keyof typeof CITY_MODELS;

/** Every file the city uses (preloaded before the first course). */
export const CITY_MODEL_FILES: readonly string[] = [
  ...new Set(Object.values(CITY_MODELS).flatMap((s: ModelSetDef) => s.files)),
];
