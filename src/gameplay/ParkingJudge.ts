// Millimetre parking judge (SPEC 3.2–3.5). Pure TS.
import { clipConvex, obbCorners, obbPolygon, polygonArea, wrapPi } from '../physics/math2d';

export interface CarPose {
  x: number;
  z: number;
  heading: number;
}

export interface SpotDef {
  x: number;
  z: number;
  heading: number;
  width: number;
  length: number;
  allowReverse: boolean;
}

export interface CarDims {
  length: number;
  width: number;
}

export interface JudgeResult {
  posErrMm: number;
  dLongMm: number; // + = past the spot centre (deeper)
  dLatMm: number; // + = to the spot's right
  angleErrDeg: number;
  signedAngleDeg: number; // + = car rotated left (counter-clockwise from above)
  reversed: boolean; // matched against heading + π
  cornerErrMm: [number, number, number, number]; // FL, FR, RL, RR
  maxCornerErrMm: number;
  insideRatio: number;
  lineTouch: boolean;
  distToSpot: number; // m, centre to centre
}

export function judge(car: CarPose, spot: SpotDef, dims: CarDims): JudgeResult {
  const fsx = Math.sin(spot.heading);
  const fsz = Math.cos(spot.heading);
  const dx = car.x - spot.x;
  const dz = car.z - spot.z;
  const dLong = dx * fsx + dz * fsz;
  const dLat = dx * -fsz + dz * fsx;

  let delta = wrapPi(car.heading - spot.heading);
  let reversed = false;
  if (spot.allowReverse && Math.abs(delta) > Math.PI / 2) {
    delta = wrapPi(delta - Math.PI);
    reversed = true;
  }
  const idealHeading = reversed ? spot.heading + Math.PI : spot.heading;

  const cc = obbCorners(car.x, car.z, car.heading, dims.length, dims.width);
  const ic = obbCorners(spot.x, spot.z, idealHeading, dims.length, dims.width);
  const cornerErrMm: [number, number, number, number] = [0, 0, 0, 0];
  let maxCorner = 0;
  for (let i = 0; i < 4; i++) {
    const e = Math.hypot(cc[i][0] - ic[i][0], cc[i][1] - ic[i][1]) * 1000;
    cornerErrMm[i] = e;
    if (e > maxCorner) maxCorner = e;
  }

  const carPoly = obbPolygon(car.x, car.z, car.heading, dims.length, dims.width);
  const spotPoly = obbPolygon(spot.x, spot.z, spot.heading, spot.length, spot.width);
  const inside = polygonArea(clipConvex(carPoly, spotPoly)) / (dims.length * dims.width);
  const insideRatio = Math.min(1, inside);

  return {
    posErrMm: Math.hypot(dLong, dLat) * 1000,
    dLongMm: dLong * 1000,
    dLatMm: dLat * 1000,
    angleErrDeg: (Math.abs(delta) * 180) / Math.PI,
    signedAngleDeg: (delta * 180) / Math.PI,
    reversed,
    cornerErrMm,
    maxCornerErrMm: maxCorner,
    insideRatio,
    lineTouch: insideRatio < 0.9999,
    distToSpot: Math.hypot(dx, dz),
  };
}
