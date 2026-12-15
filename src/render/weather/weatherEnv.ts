// v1.7 weather (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.1): the course's environment preset × the weather →
// the preset Renderer.setEnvironment takes and the look of the extras. Pure (no three). Memoised: the same
// pair always returns the same objects (Renderer.setEnvironment skips an identical preset), and CLEAR is the
// course's own preset itself — the clear look is exactly the existing one.
import { ENVIRONMENTS, type EnvName, type EnvPreset } from '../../config/environment';
import { CLEAR_LOOK, WEATHER_PRESETS, WEATHERS, type Weather, type WeatherLook } from '../../config/weather';

export interface ComposedWeather {
  env: EnvPreset;
  look: WeatherLook;
}

const memo = new Map<string, ComposedWeather>();

export function isWeather(v: unknown): v is Weather {
  return (WEATHERS as readonly unknown[]).includes(v);
}

/** Next weather in the tab order (wraps both ways). */
export function nextWeather(w: Weather, dir: -1 | 1 = 1): Weather {
  const i = WEATHERS.indexOf(w);
  return WEATHERS[(i + dir + WEATHERS.length) % WEATHERS.length];
}

export function composeWeather(envName: EnvName | undefined, weather: Weather): ComposedWeather {
  const name: EnvName = envName ?? 'day';
  const key = `${name}.${weather}`;
  let c = memo.get(key);
  if (!c) {
    const base = ENVIRONMENTS[name];
    const night = name === 'night';
    if (weather === 'clear') c = { env: base, look: { ...CLEAR_LOOK, weather, night } };
    else {
      const o = WEATHER_PRESETS[name][weather];
      c = { env: { ...base, ...o.env }, look: { ...CLEAR_LOOK, ...o.look, weather, night } };
    }
    memo.set(key, c);
  }
  return c;
}

/** three's linear fog factor at view depth `depth` (smoothstep(near, far, depth)). */
export function fogFactor(near: number, far: number, depth: number): number {
  const t = Math.min(1, Math.max(0, (depth - near) / (far - near)));
  return t * t * (3 - 2 * t);
}

/** The fog factor of a fog-resistant material (render/weather/fogResist.ts): far end stretched by `mul`. */
export function resistFogFactor(near: number, far: number, mul: number, depth: number): number {
  return fogFactor(near, near + (far - near) * mul, depth);
}

/** Fog culling distance: lights / markings stay visible to fogFar × their multiplier. */
export function cullFarOf(env: EnvPreset, look: WeatherLook): number {
  return env.fogFar * Math.max(1, look.lightFogMul, look.markFogMul);
}

/** ?weather= (null = not given / unknown). */
export function parseWeather(v: string | null): Weather | null {
  return isWeather(v) ? v : null;
}
