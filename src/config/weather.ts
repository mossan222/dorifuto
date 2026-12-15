// v1.7 weather (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3): clear / rain / fog. Visual and sound only — the
// physics, timing, traffic schedule, records, ghosts and the ranking never change with the weather.
// CLEAR is the course's environment preset as it is (config/environment.ts); RAIN / FOG override some of
// its values (uniforms only → no shader recompile) and set the look (WeatherLook) of the extras.
import type { EnvName, EnvPreset } from './environment';

export const WEATHERS = ['clear', 'rain', 'fog'] as const;
export type Weather = (typeof WEATHERS)[number];

/** Short tab / card labels (course select) and the settings menu labels. */
export const WEATHER_TAB_LABEL: Record<Weather, string> = { clear: '☀ CLEAR', rain: '🌧 RAIN', fog: '🌫 FOG' };
export const WEATHER_ICON: Record<Weather, string> = { clear: '☀', rain: '🌧', fog: '🌫' };
export const WEATHER_LABEL: Record<Weather, string> = { clear: '晴れ', rain: '雨', fog: '霧' };

/** What the weather does besides the environment preset (render/weather/weatherEnv.ts). */
export interface WeatherLook {
  weather: Weather;
  /** Night environment underneath (rain colour, windshield highlights). */
  night: boolean;
  rain: boolean;
  /** 0..1 rain streak density / rain sound. */
  rainDensity: number;
  /** Road colour multiplier (wet asphalt is darker). */
  roadTint: number;
  /** Far end multiplier of the fog for lights / reflectors (fogResist, 1 = normal fog). */
  lightFogMul: number;
  /** Same for the road markings. */
  markFogMul: number;
  /** Sodium lamp light pools: opacity multiplier (wet road glare). */
  poolOpacityMul: number;
  /** Pseudo headlight pool: brightness and length multipliers. */
  headlightMul: number;
  headlightFarMul: number;
  /** Night sky parts (touge): stars, moon, the town lights' opacity (0 = hidden), the ridge ring. */
  stars: boolean;
  moon: boolean;
  townOpacity: number;
  ridges: boolean;
  /** Far city silhouettes (SkylineTowers: own haze that ignores the scene fog). */
  towers: boolean;
}

export const CLEAR_LOOK: Omit<WeatherLook, 'weather' | 'night'> = {
  rain: false,
  rainDensity: 0,
  roadTint: 1,
  lightFogMul: 1,
  markFogMul: 1,
  poolOpacityMul: 1,
  headlightMul: 1,
  headlightFarMul: 1,
  stars: true,
  moon: true,
  townOpacity: 1,
  ridges: true,
  towers: true,
};

export interface WeatherOverride {
  env: Partial<EnvPreset>;
  look: Partial<Omit<WeatherLook, 'weather' | 'night'>>;
}

/** SPEC 3.2: overrides of RAIN / FOG on each environment. */
export const WEATHER_PRESETS: Record<EnvName, Record<Exclude<Weather, 'clear'>, WeatherOverride>> = {
  day: {
    // overcast rain: no shadows (the shadow pass stops), darker wet road, grey sky
    rain: {
      env: {
        skyTop: '#5d6b7a',
        skyHorizon: '#8e98a3',
        skyGlow: '#a9b2bb',
        glowStrength: 0.1,
        glowPower: 6,
        fogNear: 60,
        fogFar: 420,
        hemiSky: '#aab4c0',
        hemiGround: '#3a3f45',
        hemiIntensity: 1.25,
        sunColor: '#c8d0da',
        sunIntensity: 0.9,
        shadowIntensity: 0,
        shadowUpdate: false,
        exposure: 0.95,
        headlights: false,
      },
      look: { rain: true, rainDensity: 1, roadTint: 0.62, towers: false },
    },
    // white fog: short fog, soft shadows kept for the contact
    fog: {
      env: {
        skyTop: '#b9c2cb',
        skyHorizon: '#c9d0d6',
        skyGlow: '#e6eaee',
        glowStrength: 0.15,
        glowPower: 2,
        fogNear: 20,
        fogFar: 230,
        hemiSky: '#cfd6dd',
        hemiGround: '#5b6066',
        hemiIntensity: 1.35,
        sunColor: '#e8ecf0',
        sunIntensity: 1.2,
        shadowIntensity: 0.3,
        shadowUpdate: true,
        exposure: 1.0,
        headlights: false,
      },
      look: { roadTint: 0.92, lightFogMul: 1.6, markFogMul: 1.25, towers: false },
    },
  },
  night: {
    // the moon behind clouds, headlights and sodium lamps glare on the wet road
    rain: {
      env: {
        skyTop: '#05070c',
        skyHorizon: '#141a26',
        skyGlow: '#2a3346',
        glowStrength: 0.15,
        glowPower: 10,
        fogNear: 40,
        fogFar: 300,
        hemiIntensity: 0.5,
        sunColor: '#9fb4ff',
        sunIntensity: 0.25,
        shadowIntensity: 0,
        shadowUpdate: false,
        exposure: 0.92,
        headlights: true,
      },
      look: {
        rain: true,
        rainDensity: 0.85,
        roadTint: 0.55,
        poolOpacityMul: 1.6,
        headlightMul: 1.25,
        headlightFarMul: 1.15,
        lightFogMul: 1.3,
        markFogMul: 1.1,
        stars: false,
        moon: false,
        townOpacity: 0.5,
      },
    },
    // moonlit fog: the whole fog glows blue-grey, reflectors / tail lamps dot the road
    fog: {
      env: {
        skyTop: '#0b0f17',
        skyHorizon: '#232a36',
        skyGlow: '#4a5670',
        glowStrength: 0.3,
        glowPower: 2.5,
        fogNear: 12,
        fogFar: 150,
        hemiSky: '#6a7894',
        hemiGround: '#0c0e14',
        hemiIntensity: 0.6,
        sunColor: '#9fb4ff',
        sunIntensity: 0.3,
        shadowIntensity: 0,
        shadowUpdate: false,
        exposure: 0.95,
        headlights: true,
      },
      look: {
        roadTint: 0.95,
        poolOpacityMul: 1.3,
        headlightMul: 1.15,
        headlightFarMul: 0.9,
        lightFogMul: 1.8,
        markFogMul: 1.3,
        stars: false,
        moon: false,
        townOpacity: 0,
        ridges: false,
      },
    },
  },
};

/** SPEC 3.4 F-3: fog factor limits (0 = clear, 1 = fog colour) the fog presets must stay under. */
export const FOG_VISIBILITY = {
  /** MOONRIDGE night fog: the road at 100 m, lights at 100 m. */
  NIGHT_ROAD_100: 0.75,
  NIGHT_LIGHT_100: 0.35,
  /** City day fog: lights at 150 m. */
  DAY_LIGHT_150: 0.4,
};

/** Rain streaks (render/fx/RainStreaks.ts, SPEC 3.3 R-1): one LineSegments, animated on the GPU. */
export const RAIN = {
  COUNT: 1600, // streaks (desktop)
  COUNT_MOBILE: 800,
  BOX: [40, 22, 40] as const, // m: the box around the camera the streaks wrap in
  FORWARD: 8, // m: the box centre ahead of the camera
  FALL: 13, // m/s
  WIND: [1.2, 0.6] as const, // m/s (x, z)
  LEN: 0.6, // m
  LEN_PER_SPEED: 0.012, // m per m/s of the car (faster → longer, slanted)
  NEAR_CLIP: 1.6, // m: no streak this close to the camera (not inside the cabin)
  COLOR: '#cfd8e3',
  COLOR_NIGHT: '#9fb0c8',
  OPACITY: 0.35,
  OPACITY_NIGHT: 0.28,
  HEADLIT: 2.2, // brightness inside the headlight cone at night
  HEAD_NEAR: 4, // m
  HEAD_FAR: 34, // m
  HEAD_HALF_ANGLE: 20, // deg
  SPRAY_FROM: 10, // m/s: tyre spray above this speed
  SPRAY_DRIFT_MUL: 1.5,
};

/** Tyre spray in the rain (render/fx/Smoke.ts settings, SPEC 3.3 R-3). */
export const RAIN_SPRAY = {
  POOL: 120,
  RATE: 30,
  COLOR: '#dfe6ee',
  OPACITY: 0.22,
  LIFE: 0.45,
  SIZE_START: 0.4,
  SIZE_END: 1.8,
  RISE: 0.3,
  CAR_VEL: 0.35,
  JITTER: 1.2,
};

/**
 * Windshield drops and the wiper (render/fx/Windshield.ts, render/weather/wiper.ts; SPEC 3.3 R-4). The glass
 * is measured in metres from the centre of its bottom edge (x to the driver's right, y up along the glass).
 */
export const WIPER = {
  PERIOD: 1.6, // s: out + back + rest
  OUT: 0.5, // s
  BACK: 0.5, // s
  SWEEP_DEG: 100, // blade angle 0 → SWEEP → 0
  REST_DEG: 5, // blade direction at rest (0 = pointing to the driver's right, CCW up)
  PIVOT: [-0.35, -0.06] as const, // m (x, y) on the glass plane
  BLADE_IN: 0.1, // m from the pivot
  BLADE_OUT: 1.15, // m
  BLADE_W: 0.012, // m half width
};

export const WINDSHIELD = {
  INSET: 0.012, // m inside the glass
  DROP_TEX: 256, // px
  DROPS: 70,
  TILE: [2.2, 1] as const, // drop texture repeats across the glass
  REGROW: 1.4, // s: the drops come back within this after the blade passed
  MAX_OPACITY: 0.55,
  SCROLL_PER_SPEED: 0.004, // texture v per m/s per s (drops run up the glass)
  NIGHT: 0.6, // highlight multiplier at night
};

/** Rain sound (audio/LoopSounds.ts) and the wiper squeak (audio/Sfx.ts), SPEC 3.3 R-5. */
export const RAIN_AUDIO = {
  F: 2200, // Hz bandpass centre
  Q: 0.6,
  GAIN: 0.05, // × rainDensity
  GAIN_V: 0.02, // + per (speed / 60 m/s)
  CABIN_LOWPASS: 1600, // Hz in the cockpit view (rain on the roof)
  OPEN_LOWPASS: 18000,
  CABIN_GAIN: 1.3,
  WIPER_F: 900,
  WIPER_Q: 2,
  WIPER_DUR: 0.06, // s
  WIPER_GAIN: 0.04,
};
