// Car visual model interface + factory.
// The rest of the game only talks to `CarModel`, so the procedural model can be swapped for an
// external .glb later: load it with GLTFLoader, then wrap `gltf.scene` in an object implementing
// this interface (e.g. wheels from nodes named "wheel_FL"/"wheel_FR"/"wheel_RL"/"wheel_RR",
// body = the node that should roll/pitch, lights = materials named "brake"/"reverse").
import type * as THREE from 'three';
import { createProceduralCar } from './proceduralCar';

export interface CarWheel {
  /** Positioned at the hub; rotated around Y for steering (front wheels only). */
  pivot: THREE.Object3D;
  /** Child of pivot; rotated around X for rolling. */
  spin: THREE.Object3D;
  front: boolean;
  radius: number;
}

export interface CarLights {
  brake: boolean;
  reverse: boolean;
  /** Boosting: tail lamps glow (SPEC 6.8; braking wins). */
  boost?: boolean;
}

export interface CarModel {
  /** Origin at the footprint centre on the ground, facing +Z (Three.js rotation.y = heading). */
  readonly root: THREE.Group;
  /** Sprung part (everything except wheels) — receives roll / pitch. */
  readonly body: THREE.Object3D;
  /** FL, FR, RL, RR. */
  readonly wheels: CarWheel[];
  /** Exhaust tips (children of body, facing −Z): afterfire anchors (SPEC 6.5). May be empty. */
  readonly exhausts: THREE.Object3D[];
  /**
   * Parts never seen from the driver's seat (wheels, tail / reverse lamps, pipes): hidden in the cockpit
   * view (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.7). Optional.
   */
  readonly exteriorOnly?: THREE.Object3D[];
  setLights(lights: CarLights): void;
}

/**
 * Body style of the procedural car: player hatchback or the taller traffic van; v1.5 skins
 * (config/skins.ts): 'hearse' (REQUIEM) / 'panda' (TOUGE PANDA) — same footprint, wheels and exhausts.
 */
export type CarStyle = 'sport' | 'van' | 'hearse' | 'panda';

export interface CarModelOptions {
  style?: CarStyle;
  length: number;
  width: number;
  wheelbase: number;
  paint?: string;
  /** Second paint of a skin body (hearse curtains / panda lower half). */
  paint2?: string;
  /** Chrome parts of a skin body (hearse). */
  chrome?: string;
  castShadow?: boolean;
}

export type CarModelFactory = (opts: CarModelOptions) => CarModel;

let factory: CarModelFactory = createProceduralCar;

/** Replace the model factory (e.g. with a GLTF-based one). */
export function setCarModelFactory(f: CarModelFactory): void {
  factory = f;
}

export function createCarModel(opts: CarModelOptions): CarModel {
  return factory(opts);
}
