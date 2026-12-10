// City GLB catalogue: Kenney "City Kit Commercial" / "City Kit Roads" (CC0) under public/models/city/.
// Only files that exist there are listed (ids are paths without ".glb").
// Model-local axes measured from the files: building storefronts face -Z, lamp arms point -Z,
// traffic-light lenses and sign faces point -X. `faceYaw` turns that axis onto local +X, which is the facing
// convention of CityLayout (`rot` / `face` = rotation.y that points local +X at the target).

export const CITY_ASSET_ROOT = 'models/city/';

const FACE_NEG_Z = -Math.PI / 2;
const FACE_NEG_X = Math.PI;
const FACE_POS_X = 0;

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
  /** Stage-defined building obstacles: stretched to the exact obstacle footprint. */
  block: {
    files: ['commercial/low-detail-building-wide-a', 'commercial/low-detail-building-wide-b'],
    faceYaw: FACE_NEG_Z,
    anchor: 'center',
  },
  lamp: { files: ['roads/light-curved', 'roads/light-square'], height: 5.4, faceYaw: FACE_NEG_Z, anchor: 'origin' },
  trafficLight: { files: ['roads/traffic-light'], height: 4.6, faceYaw: FACE_NEG_X, anchor: 'origin' },
  sign: { files: ['roads/road-sign-warning'], height: 3.0, faceYaw: FACE_NEG_X, anchor: 'origin' },
  parasol: { files: ['commercial/detail-parasol-a', 'commercial/detail-parasol-b'], height: 2.5, faceYaw: 0, anchor: 'center' },
  dumpster: { files: ['roads/dumpster'], height: 1.3, faceYaw: FACE_POS_X, anchor: 'center' },
  cone: { files: ['roads/construction-cone'], height: 0.7, faceYaw: 0, anchor: 'center' },
} satisfies Record<string, ModelSetDef>;

export type CityModelSet = keyof typeof CITY_MODELS;

/** Every file the city uses (preloaded before the first stage). */
export const CITY_MODEL_FILES: readonly string[] = [
  ...new Set(Object.values(CITY_MODELS).flatMap((s: ModelSetDef) => s.files)),
];
