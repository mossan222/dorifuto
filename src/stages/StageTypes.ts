// Stage data format (SPEC 6.1). Coordinates in metres, headings in radians.
import type { SpotDef } from '../gameplay/ParkingJudge';

export interface RoadDef {
  kind: 'road' | 'intersection' | 'crosswalk';
  x: number; // centre
  z: number;
  width: number; // across the road (local X)
  length: number; // along the road (local Z)
  heading: number;
}

export type ObstacleKind = 'wall' | 'building' | 'parkedCar' | 'pylon' | 'planter' | 'guardrail';

export interface ObstacleDef {
  kind: ObstacleKind;
  x: number;
  z: number;
  width: number;
  length: number;
  heading: number;
  height?: number;
}

export interface BuildingDef {
  x: number;
  z: number;
  width: number;
  length: number;
  height: number;
  heading: number;
}

export interface StageDef {
  id: string;
  name: string;
  timeLimit: number;
  parTime: number;
  start: { x: number; z: number; heading: number; speed: number };
  spot: SpotDef;
  /** Non-target painted spots (decoration). */
  dummySpots: SpotDef[];
  floor: { kind: 'ground' | 'rooftop'; polygon?: [number, number][]; height?: number };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  roads: RoadDef[];
  obstacles: ObstacleDef[];
  decor: { seed: number; trees: number; buildings: 'auto' | BuildingDef[]; cones?: [number, number][] };
}
