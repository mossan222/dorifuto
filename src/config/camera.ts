// Camera parameters (SPEC 5). Phase 1 uses the chase camera only.

export const CAMERA = {
  chase: {
    offset: { x: 0, y: 3.2, z: -6.5 }, // car-local (behind and above)
    lookAhead: 4.0, // m ahead of the car
    lookHeight: 0.8,
    posRate: 6, // 1/s exponential follow
    yawRate: 8, // 1/s heading follow
    fov: 62,
  },
  near: 0.1,
  far: 400,
};
