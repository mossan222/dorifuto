// Lighting environment presets (SPEC_TOUGE_COURSE 3.5): the course's `scenery.env` picks one at course
// change (Renderer.setEnvironment). Only colours, intensities, fog distances and the exposure change — all
// uniforms — so the light set, fog type, shadow setup and tone mapping stay identical on every course and
// the shaders compiled by Game.warmup() are reused as they are (no recompile on a course switch).
import { LIGHTING } from './lighting';
import { PALETTE } from './palette';

export interface EnvPreset {
  skyTop: string;
  /** Sky horizon; also the fog colour and the scene background. */
  skyHorizon: string;
  /** Sky glow around the sun / moon. */
  skyGlow: string;
  /** Direction towards the glow (sun by day, moon by night; normalised at use). */
  glowDirection: readonly [number, number, number];
  glowPower: number;
  glowStrength: number;
  fogNear: number;
  fogFar: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  /** The directional (sun / moon) light; its direction and shadow box never change. */
  sunColor: string;
  sunIntensity: number;
  /** 0..1: shadow darkness (LightShadow.intensity, a uniform). 0 = no visible shadows (night). */
  shadowIntensity: number;
  /** false = the shadow map is no longer redrawn every frame (night: nothing to see, saves a pass). */
  shadowUpdate: boolean;
  exposure: number;
  /** Pseudo headlight pool ahead of the car (render/fx/HeadlightPool.ts). */
  headlights: boolean;
}

export type EnvName = 'day' | 'night';

export const ENVIRONMENTS: Record<EnvName, EnvPreset> = {
  // the existing look (values moved here by reference: lighting.ts / palette.ts stay the source)
  day: {
    skyTop: PALETTE.skyTop,
    skyHorizon: PALETTE.skyHorizon,
    skyGlow: PALETTE.skySunGlow,
    glowDirection: LIGHTING.sunDirection,
    glowPower: LIGHTING.sunGlowPower,
    glowStrength: LIGHTING.sunGlowStrength,
    fogNear: LIGHTING.fogNear,
    fogFar: LIGHTING.fogFar,
    hemiSky: PALETTE.hemiSky,
    hemiGround: PALETTE.hemiGround,
    hemiIntensity: LIGHTING.hemiIntensity,
    sunColor: PALETTE.sun,
    sunIntensity: LIGHTING.sunIntensity,
    shadowIntensity: 1,
    shadowUpdate: true,
    exposure: LIGHTING.toneMappingExposure,
    headlights: false,
  },
  // deep night on the pass: moonlit, short fog, the road read through lines / reflectors / headlights
  night: {
    skyTop: '#04070f',
    skyHorizon: '#16203a',
    skyGlow: '#3a4a78',
    glowDirection: [0.55, 0.5, -0.65],
    glowPower: 10,
    glowStrength: 0.55,
    fogNear: 60,
    fogFar: 380,
    hemiSky: '#5a6f9a',
    hemiGround: '#0a0c12',
    hemiIntensity: 0.55,
    sunColor: '#9fb4ff',
    sunIntensity: 0.45,
    shadowIntensity: 0,
    shadowUpdate: false,
    exposure: 0.9,
    headlights: true,
  },
};

export function envFor(name: EnvName | undefined): EnvPreset {
  return ENVIRONMENTS[name ?? 'day'];
}
