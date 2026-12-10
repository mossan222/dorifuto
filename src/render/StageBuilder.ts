// StageDef → THREE.Group (cached per stage): ground, roads/sidewalks, city, props, obstacles, spot.
// The city is built from preloaded GLB models (CityModels); anything missing falls back to the
// procedural box buildings / props. Obstacle collision lives in physics/Collision (driven by Game).
import * as THREE from 'three';
import { PALETTE } from '../config/palette';
import type { StageDef } from '../stages/StageTypes';
import { buildBuildings } from './builders/Buildings';
import { CITY, generateCity } from './builders/CityLayout';
import { buildCityModels, cityCatalog } from './builders/CityModels';
import { buildGuides } from './builders/GuidePaint';
import { buildSpot } from './builders/ParkingSpot';
import { buildProps } from './builders/Props';
import { buildRoads } from './builders/Road';
import { createCarModel } from './car/CarMesh';
import { TUNING } from '../config/tuning';

export interface StageView {
  group: THREE.Group;
  update(time: number): void;
}

const cache = new Map<string, StageView>();

function build(stage: StageDef): StageView {
  const group = new THREE.Group();
  const b = stage.bounds;
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const size = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) + 500;

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: PALETTE.ground }),
  );
  ground.position.set(cx, -0.02, cz);
  ground.receiveShadow = true;
  group.add(ground);

  const city = generateCity(stage, CITY, cityCatalog());
  group.add(buildRoads(stage, city));

  // pylons share the cone prop; other simple obstacles are boxes
  city.cones.push(
    ...stage.obstacles.filter((o) => o.kind === 'pylon').map((o) => ({ x: o.x, z: o.z, rot: o.heading, scale: 1 })),
  );

  // GLB buildings (incl. stage building obstacles) + street furniture; procedural fallbacks for the rest
  const models = buildCityModels(city, stage);
  group.add(models.group);
  if (models.fallbackLots.length) group.add(buildBuildings(models.fallbackLots, stage.decor.seed));
  group.add(buildProps({ trees: city.trees, lamps: models.fallbackLamps, cones: models.fallbackCones }, stage.decor.seed));

  let paint = 0;
  for (const o of stage.obstacles) {
    if (o.kind === 'parkedCar') {
      const car = createCarModel({
        length: TUNING.CAR_LENGTH,
        width: TUNING.CAR_WIDTH,
        wheelbase: TUNING.WHEELBASE,
        paint: PALETTE.parkedPaints[paint++ % PALETTE.parkedPaints.length],
      });
      car.root.position.set(o.x, 0, o.z);
      car.root.rotation.y = o.heading;
      group.add(car.root);
    } else if (o.kind === 'wall' || o.kind === 'planter' || o.kind === 'guardrail') {
      const h = o.height ?? (o.kind === 'guardrail' ? 0.8 : 1.0);
      const color = o.kind === 'planter' ? PALETTE.leaf : o.kind === 'guardrail' ? PALETTE.guardrail : PALETTE.curb;
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(o.width, h, o.length),
        new THREE.MeshLambertMaterial({ color, flatShading: true }),
      );
      m.position.set(o.x, h / 2, o.z);
      m.rotation.y = o.heading;
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
  }

  const guides = buildGuides(stage.guides ?? []);
  if (guides) group.add(guides);

  const spot = buildSpot(stage.spot, stage.dummySpots);
  group.add(spot.group);

  return { group, update: (t) => spot.update(t) };
}

export function getStageView(stage: StageDef): StageView {
  let v = cache.get(stage.id);
  if (!v) {
    v = build(stage);
    cache.set(stage.id, v);
  }
  return v;
}
