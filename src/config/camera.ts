// Chase camera parameters (SPEC 6.1 / 6.2). Shake: config/fx.ts (SPEC 6.3).

export const CAMERA = {
  chase: {
    offset: { x: 0, y: 2.9, z: -7.0 }, // car-local (behind and above)
    lookAheadBase: 12, // m ahead of the car …
    lookAheadPerSpeed: 0.1, // … + this × v (faster → look further)
    lookHeight: 0.6,
    posRate: 9, // 1/s exponential follow (x, y, z)
    yawRate: 8, // 1/s heading follow (grip)
    yawRateDrift: 3.5, // 1/s heading follow while drifting (camera lags → slide angle visible)
    velocityBlend: 0.35, // camera yaw = lerp(heading, velocity direction, this)
    slideVelocityBlend: 0.6, // … rising to this at slideSlip
    slideSlip: 45, // deg
    slideMinSpeed: 2, // m/s: below this the velocity direction is not used
    lateralDrift: 0.9, // m sideways shift toward the outside of the slide
    rollPerSlip: 0.05, // rad per rad of slip
    rollMax: 3, // deg
    rollRate: 5, // 1/s
    bankFollow: 0.5, // share of the road bank applied to the camera roll
    minClearance: 1.2, // m above the road surface under the camera (SPEC 2.7)
  },
  fov: {
    base: 62,
    speed: 14, // + at 60 m/s (from 20 m/s)
    speedFrom: 20, // m/s
    speedTo: 60, // m/s
    boost: 9, // × boost envelope
    drift: 3,
    max: 92,
    rate: 6, // 1/s
    // FOV kick per boost event (+deg, decays kick·exp(−dt/kickTau)); fovT is still capped by max
    kick: { mt1: 3, mt2: 5, mt3: 8, gate: 10, nearMiss: 2, land: 4, pin: 2, razor: 4, boso: 10 } as Record<string, number>,
    kickTau: 0.35, // s
  },
  // boost dolly: offset.z −= dollyBack·boostEnv, offset.y −= dollyDrop·boostEnv (lower, further back)
  dolly: {
    back: 1.2, // m (DOLLY_BOOST)
    drop: 0.3, // m
  },
  near: 0.1,
  far: 1200,
  FREEZE_LOOK_TIME: 1.2, // s: course-out (SPEC 11.3) — the stopped camera keeps watching the car this long
};
