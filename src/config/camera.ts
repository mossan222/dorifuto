// Camera parameters (SPEC 5.2 / 5.3).

export const CAMERA = {
  chase: {
    offset: { x: 0, y: 3.6, z: -7.4 }, // car-local (behind and above)
    lookAhead: 9.0, // m ahead of the car → car sits in the lower part of the frame
    lookHeight: 0.4,
    posRate: 7, // 1/s exponential follow
    yawRate: 8, // 1/s heading follow (grip)
    yawRateDrift: 3.5, // 1/s heading follow while drifting (camera lags → slide angle visible)
    velocityBlend: 0.35, // camera yaw = lerp(heading, velocity direction, this)
    slideVelocityBlend: 0.85, // … rising to this at slideSlip (handbrake slides: look where the car goes)
    slideSlip: 60, // deg
    slideMinSpeed: 2, // m/s: below this the velocity direction is not used
    fov: 60, // base FOV
    fovSpeed: 12, // + at max speed
    fovDrift: 4, // + while drifting
    fovRate: 3, // 1/s
    lateralDrift: 0.8, // m sideways shift toward the outside of the slide
    rollPerSlip: 0.05, // rad per rad of slip
    rollMax: 3, // deg
    rollRate: 5, // 1/s
  },
  near: 0.1,
  far: 400,
};
