// v1.7 weather (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3 / 6.1): preset composition (memoised, CLEAR = the existing
// preset), the fog visibility limits, fog culling distance, the shared fog-resist uniform and the wet-road tint.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ENVIRONMENTS, type EnvName } from '../src/config/environment';
import { FOG_VISIBILITY, WEATHERS } from '../src/config/weather';
import { applyWeatherMaterials, fogResist, LIGHT_FOG_MUL, MARK_FOG_MUL, registerPool, registerRoad } from '../src/render/weather/fogResist';
import { composeWeather, cullFarOf, fogFactor, nextWeather, parseWeather, resistFogFactor } from '../src/render/weather/weatherEnv';

const ENVS: EnvName[] = ['day', 'night'];

describe('composeWeather', () => {
  it('CLEAR is the course preset itself (same reference: the look never changes)', () => {
    for (const e of ENVS) {
      const c = composeWeather(e, 'clear');
      expect(c.env).toBe(ENVIRONMENTS[e]);
      expect(c.look.rain).toBe(false);
      expect(c.look.lightFogMul).toBe(1);
      expect(c.look.roadTint).toBe(1);
    }
    expect(composeWeather(undefined, 'clear').env).toBe(ENVIRONMENTS.day);
  });

  it('memoised: the same pair returns the same objects (Renderer.setEnvironment skips it)', () => {
    for (const e of ENVS) for (const w of WEATHERS) expect(composeWeather(e, w)).toBe(composeWeather(e, w));
  });

  it('overrides only existing preset fields (uniform values): same keys and value types as the base', () => {
    for (const e of ENVS) {
      const base = ENVIRONMENTS[e];
      for (const w of WEATHERS) {
        const env = composeWeather(e, w).env;
        expect(Object.keys(env).sort()).toEqual(Object.keys(base).sort());
        for (const k of Object.keys(base) as (keyof typeof base)[]) expect(typeof env[k]).toBe(typeof base[k]);
      }
    }
  });

  it('every pair: fogNear < fogFar, no shadow redraw ⇒ no visible shadow, rain ⇔ density > 0', () => {
    for (const e of ENVS) {
      for (const w of WEATHERS) {
        const { env, look } = composeWeather(e, w);
        expect(env.fogNear).toBeLessThan(env.fogFar);
        if (!env.shadowUpdate) expect(env.shadowIntensity).toBe(0);
        expect(look.rain).toBe(look.rainDensity > 0);
        expect(look.rain).toBe(w === 'rain');
        expect(look.night).toBe(e === 'night');
      }
    }
  });

  it('rain darkens the road and stops the day shadow pass; fog shortens the fog', () => {
    const r = composeWeather('day', 'rain');
    expect(r.look.roadTint).toBeLessThan(1);
    expect(r.env.shadowUpdate).toBe(false);
    expect(r.look.towers).toBe(false);
    for (const e of ENVS) expect(composeWeather(e, 'fog').env.fogFar).toBeLessThan(ENVIRONMENTS[e].fogFar);
    const nf = composeWeather('night', 'fog').look;
    expect(nf.stars).toBe(false);
    expect(nf.moon).toBe(false);
    expect(nf.townOpacity).toBe(0);
  });

  it('SPEC 3.4 F-3: the fogs stay drivable (road / lights readable at the speeds of each course)', () => {
    const nf = composeWeather('night', 'fog');
    expect(fogFactor(nf.env.fogNear, nf.env.fogFar, 100)).toBeLessThanOrEqual(FOG_VISIBILITY.NIGHT_ROAD_100);
    expect(resistFogFactor(nf.env.fogNear, nf.env.fogFar, nf.look.lightFogMul, 100)).toBeLessThanOrEqual(FOG_VISIBILITY.NIGHT_LIGHT_100);
    const df = composeWeather('day', 'fog');
    expect(resistFogFactor(df.env.fogNear, df.env.fogFar, df.look.lightFogMul, 150)).toBeLessThanOrEqual(FOG_VISIBILITY.DAY_LIGHT_150);
    // the resist factor never exceeds the plain fog, and 1.0 is exactly the plain fog
    for (const d of [0, 30, 80, 200, 400]) {
      expect(resistFogFactor(20, 230, 1, d)).toBeCloseTo(fogFactor(20, 230, d), 12);
      expect(resistFogFactor(20, 230, 1.6, d)).toBeLessThanOrEqual(fogFactor(20, 230, d) + 1e-12);
    }
  });

  it('fog culling reaches the lights but stays shorter than CLEAR in fog (lighter to draw)', () => {
    for (const e of ENVS) {
      const clear = composeWeather(e, 'clear');
      expect(cullFarOf(clear.env, clear.look)).toBe(clear.env.fogFar);
      const fog = composeWeather(e, 'fog');
      const cull = cullFarOf(fog.env, fog.look);
      expect(cull).toBeGreaterThanOrEqual(fog.env.fogFar * fog.look.lightFogMul);
      expect(cull).toBeLessThan(clear.env.fogFar);
    }
  });

  it('tab order and ?weather= parsing', () => {
    expect(nextWeather('clear')).toBe('rain');
    expect(nextWeather('fog')).toBe('clear');
    expect(nextWeather('clear', -1)).toBe('fog');
    expect(parseWeather('fog')).toBe('fog');
    expect(parseWeather('snow')).toBeNull();
    expect(parseWeather(null)).toBeNull();
  });
});

describe('fog resist and weather materials (no WebGL)', () => {
  it('fogResist: one shared uniform, fog_fragment replaced, own program key per kind', () => {
    const a = fogResist(new THREE.MeshBasicMaterial());
    const b = fogResist(new THREE.MeshLambertMaterial(), 'mark');
    const shader = { uniforms: {} as Record<string, { value: unknown }>, fragmentShader: 'void main() {\n#include <fog_fragment>\n}', vertexShader: '' };
    a.onBeforeCompile(shader as never, null as never);
    expect(shader.uniforms.uFogResist).toBe(LIGHT_FOG_MUL);
    expect(shader.fragmentShader).not.toContain('#include <fog_fragment>');
    expect(shader.fragmentShader).toContain('uFogResist');
    expect(a.customProgramCacheKey()).toContain('fogResist-light');
    expect(b.customProgramCacheKey()).toContain('fogResist-mark');
    // applying twice changes nothing
    expect(fogResist(a)).toBe(a);
    expect(a.customProgramCacheKey().match(/fogResist/g)).toHaveLength(1);
  });

  it('applyWeatherMaterials: uniform values only (mul, road colour, pool opacity); CLEAR restores them', () => {
    const road = registerRoad(new THREE.MeshLambertMaterial({ color: '#808080' }));
    const pool = registerPool(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5 }));
    const base = road.color.clone();
    const rain = composeWeather('night', 'rain').look;
    applyWeatherMaterials(rain);
    expect(road.color.r).toBeCloseTo(base.r * rain.roadTint, 6);
    expect(pool.opacity).toBeCloseTo(Math.min(1, 0.5 * rain.poolOpacityMul), 6);
    expect(LIGHT_FOG_MUL.value).toBe(rain.lightFogMul);
    expect(MARK_FOG_MUL.value).toBe(rain.markFogMul);
    applyWeatherMaterials(composeWeather('night', 'clear').look);
    expect(road.color.equals(base)).toBe(true);
    expect(pool.opacity).toBe(0.5);
    expect(LIGHT_FOG_MUL.value).toBe(1);
  });
});
