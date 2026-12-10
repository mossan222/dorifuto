// Lighting / atmosphere parameters (renderer, sun shadows, fog, sky dome).

export const LIGHTING = {
  toneMappingExposure: 1.05, // ACES Filmic
  hemiIntensity: 1.1,
  sunIntensity: 2.9,
  sunDirection: [-0.45, 1, 0.35] as const, // towards the sun (normalised at use)
  sunDistance: 100, // m from the shadow focus point to the light
  shadowFar: 200, // shadow camera depth (covers 55 m towers above the focus)
  shadowMapSize: 2048,
  shadowStageFrac: 0.28, // shadow half size = stage diagonal × this …
  shadowHalfMin: 28, // … clamped to [min, max] m
  shadowHalfMax: 44,
  shadowLead: 0.45, // shift the shadow box ahead of the car by this fraction of its half size
  shadowBias: -0.0004,
  shadowNormalBias: 0.03,
  fogNear: 55,
  fogFar: 260,
  skyRadius: 340,
  skyWidthSegments: 32,
  skyHeightSegments: 24,
  skyGradientPower: 0.55, // horizon → zenith blend curve
  sunGlowPower: 6, // falloff of the sky brightening around the sun
  sunGlowStrength: 0.45,
};
