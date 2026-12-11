// CourseDef → THREE.Group (cached per course): ground, ground street, elevated deck, pillars, lamps
// and the city around it. Build once per course; switching back is free (SPEC 10.4).
import * as THREE from 'three';
import { HIGHWAY_CITY } from '../config/highwayCity';
import { PALETTE } from '../config/palette';
import type { CourseDef } from '../courses/CourseTypes';
import type { Track } from '../physics/track/Track';
import { buildBuildings } from './builders/Buildings';
import { buildHighwayCityModels, cityCatalog } from './builders/CityModels';
import { buildHighwayDeck } from './builders/HighwayDeck';
import { generateHighwayCity } from './builders/HighwayCityLayout';
import { buildHighwayProps, lampPlacements } from './builders/HighwayProps';
import { buildProps } from './builders/Props';

export interface CourseView {
  group: THREE.Group;
  update(time: number): void;
}

export interface CourseViewOptions {
  /** Skip the city (deck-only view, for draw-call checks). */
  noCity?: boolean;
}

const cache = new Map<string, CourseView>();

function build(course: CourseDef, track: Track, opts: CourseViewOptions): CourseView {
  const group = new THREE.Group();
  group.name = `course-${course.id}`;

  // ground plane covering the course and the skyline scatter
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let k = 0; k < track.x.length; k++) {
    minX = Math.min(minX, track.x[k]);
    maxX = Math.max(maxX, track.x[k]);
    minZ = Math.min(minZ, track.z[k]);
    maxZ = Math.max(maxZ, track.z[k]);
  }
  const m = HIGHWAY_CITY.GROUND_MARGIN;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(maxX - minX + 2 * m, maxZ - minZ + 2 * m).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: PALETTE.ground }),
  );
  ground.position.set((minX + maxX) / 2, -0.02, (minZ + maxZ) / 2);
  ground.receiveShadow = true;
  group.add(ground);

  group.add(buildHighwayDeck(course, track));
  group.add(buildHighwayProps(track));

  const lamps = lampPlacements(track);
  if (opts.noCity) {
    group.add(buildProps({ trees: [], lamps, cones: [] }, course.scenery.seed));
  } else {
    const layout = generateHighwayCity(track, course.scenery, cityCatalog());
    const models = buildHighwayCityModels(layout, lamps);
    group.add(models.group);
    if (models.fallbackLots.length) group.add(buildBuildings(models.fallbackLots, course.scenery.seed));
    if (models.fallbackLamps.length) {
      group.add(buildProps({ trees: [], lamps: models.fallbackLamps, cones: [] }, course.scenery.seed));
    }
  }

  return { group, update: () => {} };
}

export function getCourseView(course: CourseDef, track: Track, opts: CourseViewOptions = {}): CourseView {
  const key = `${course.id}${opts.noCity ? ':nocity' : ''}`;
  let v = cache.get(key);
  if (!v) {
    v = build(course, track, opts);
    cache.set(key, v);
  }
  return v;
}
