// Lighting / atmosphere parameters (renderer, sun shadows, fog, sky dome). SPEC 6.9.

export const LIGHTING = {
  toneMappingExposure: 1.05, // ACES Filmic
  hemiIntensity: 1.1,
  sunIntensity: 2.9,
  sunDirection: [-0.45, 1, 0.35] as const, // towards the sun (normalised at use)
  sunDistance: 160, // m from the shadow focus point to the light
  shadowFar: 320, // shadow camera depth (covers towers rising far above the deck)
  shadowMapSize: 2048,
  shadowHalf: 45, // m: fixed shadow box half size, following the car
  shadowLead: 0.45, // shift the shadow box ahead of the car by this fraction of its half size
  shadowBias: -0.0004,
  shadowNormalBias: 0.03,
  fogNear: 150,
  fogFar: 650,
  skyRadius: 1000,
  skyWidthSegments: 32,
  skyHeightSegments: 24,
  skyGradientPower: 0.55, // horizon → zenith blend curve
  sunGlowPower: 6, // falloff of the sky brightening around the sun
  sunGlowStrength: 0.45,
};
