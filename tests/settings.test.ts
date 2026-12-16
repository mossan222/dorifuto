// Settings (SPEC 5.6, TASKS 4-9, v1.4 review): every item goes saved value → applySettings → the real
// camera / speed lines / ghosts / volume, and ON / OFF (min / max) actually changes what is drawn.
// Three.js math only (no WebGL).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CameraRig } from '../src/camera/CameraRig';
import { CAMERA } from '../src/config/camera';
import { EventBus } from '../src/core/EventBus';
import { applySettings, type SettingsTargets } from '../src/core/settingsApply';
import { createCarState, resetCarState } from '../src/physics/CarPhysics';
import type { RenderPose } from '../src/render/CarView';
import { SpeedLines } from '../src/render/fx/SpeedLines';
import { DEFAULT_SETTINGS, SAVE_KEY, SAVE_VERSION, SaveStore, type Settings, type StorageLike } from '../src/save/SaveStore';

class MemStorage implements StorageLike {
  map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

const DT = 1 / 60;
const pose: RenderPose = { x: 0, z: 0, heading: 0, y: 0, pitch: 0, bank: 0 };

function rig(speed = 40) {
  const cam = new THREE.PerspectiveCamera(CAMERA.fov.base, 16 / 9, CAMERA.near, CAMERA.far);
  const r = new CameraRig(cam);
  const bus = new EventBus();
  r.subscribe(bus);
  const car = createCarState();
  resetCarState(car, 0, 0, 0, speed);
  r.snap(pose);
  return { cam, r, bus, car };
}

/** Camera offset from a rig that saw no event (same noise clock). */
function shakeOffset(scale: number): number {
  const a = rig();
  const ref = rig();
  a.r.shakeScale = scale;
  a.bus.emit('crash', { cause: 'sedan', side: 1 });
  let max = 0;
  for (let i = 0; i < 20; i++) {
    a.r.update(pose, a.car, DT, { boostEnv: 0 });
    ref.r.update(pose, ref.car, DT, { boostEnv: 0 });
    max = Math.max(max, a.cam.position.distanceTo(ref.cam.position) + a.cam.quaternion.angleTo(ref.cam.quaternion));
  }
  return max;
}

function targets(over: Partial<SettingsTargets> = {}) {
  const log: string[] = [];
  const t: SettingsTargets = {
    setVolume: (v) => log.push(`vol ${v}`),
    camera: { shakeScale: -1, fovFx: true },
    speedLines: { enabled: true },
    setShowGhost: (on) => log.push(`ghost ${on}`),
    setTopGhost: (on) => log.push(`top ${on}`),
    ...over,
  };
  return { t, log };
}

describe('settings: saved values (SaveStore)', () => {
  it('every item round-trips, topGhost (v1.4) defaults to ON', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    expect(s.getSettings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.topGhost).toBe(true);
    const all: Settings = { volume: 0.3, showGhost: false, topGhost: false, shake: 0, fovFx: false, speedLines: false, autoAccel: false, cameraView: 'cockpit', introCam: false, weather: 'fog', rearView: 'mirror', photoWatermark: false };
    s.setSettings(all);
    expect(new SaveStore(st).getSettings()).toEqual(all);
  });

  it('v1.7 weather / rearView: defaults clear / radar, bad values sanitised, unknown fields kept, same data version', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    expect(DEFAULT_SETTINGS.weather).toBe('clear');
    expect(DEFAULT_SETTINGS.rearView).toBe('radar');
    s.setSettings({ weather: 'rain' });
    const raw = JSON.parse(st.getItem(SAVE_KEY)!);
    expect(raw.version).toBe(SAVE_VERSION);
    expect(raw.settings.weather).toBe('rain');
    expect(new SaveStore(st).getSettings().weather).toBe('rain');
    // saved for every course: not under the records
    expect(JSON.stringify(raw.records)).not.toContain('rain');
    raw.settings.weather = 'snow';
    raw.settings.rearView = 42;
    raw.settings.future = 'x';
    st.setItem(SAVE_KEY, JSON.stringify(raw));
    const re = new SaveStore(st);
    expect(re.getSettings().weather).toBe('clear');
    expect(re.getSettings().rearView).toBe('radar');
    re.setSettings({ rearView: 'off' });
    expect(JSON.parse(st.getItem(SAVE_KEY)!).settings.future).toBe('x');
  });
});

describe('settings: applySettings reaches every target', () => {
  it('volume, shake, FOV, speed lines, PB ghost and #1 ghost', () => {
    const { t, log } = targets();
    applySettings({ ...DEFAULT_SETTINGS, volume: 0.4, shake: 0.25, fovFx: false, speedLines: false, showGhost: false, topGhost: false }, t);
    expect(log).toEqual(['vol 0.4', 'ghost false', 'top false']);
    expect(t.camera).toEqual({ shakeScale: 0.25, fovFx: false });
    expect(t.speedLines.enabled).toBe(false);
  });

  it('v1.7 weather and rear view go to their setters', () => {
    const { t, log } = targets({ setWeather: (w) => log.push(`weather ${w}`), setRearView: (v) => log.push(`rear ${v}`) });
    applySettings({ ...DEFAULT_SETTINGS, weather: 'fog', rearView: 'mirror' }, t);
    expect(log).toContain('weather fog');
    expect(log).toContain('rear mirror');
  });

  it('without Web Audio (no setVolume) the rest still applies', () => {
    const { t } = targets({ setVolume: undefined });
    applySettings({ ...DEFAULT_SETTINGS, shake: 0.5 }, t);
    expect(t.camera.shakeScale).toBe(0.5);
  });

  it('drives the real CameraRig and SpeedLines', () => {
    const { r } = rig();
    const sl = new SpeedLines();
    const { t } = targets({ camera: r, speedLines: sl });
    applySettings({ ...DEFAULT_SETTINGS, shake: 0, fovFx: false, speedLines: false }, t);
    expect(r.shakeScale).toBe(0);
    expect(r.fovFx).toBe(false);
    expect(sl.enabled).toBe(false);
  });
});

describe('settings: camera shake (0 … 100 %)', () => {
  it('0 % never moves the camera, 50 % about half of 100 %', () => {
    expect(shakeOffset(0)).toBe(0);
    const full = shakeOffset(1);
    const half = shakeOffset(0.5);
    expect(full).toBeGreaterThan(0.05);
    expect(half / full).toBeGreaterThan(0.4);
    expect(half / full).toBeLessThan(0.6);
  });

  it('out-of-range values are clamped', () => {
    const { r } = rig();
    r.shakeScale = 3;
    expect(r.shakeScale).toBe(1);
    r.shakeScale = -1;
    expect(r.shakeScale).toBe(0);
  });
});

describe('settings: FOV effects', () => {
  it('ON widens the FOV with speed / boost / kicks; OFF keeps it at base', () => {
    for (const on of [true, false]) {
      const { cam, r, bus, car } = rig(70);
      r.fovFx = on;
      car.drifting = true;
      let max = 0;
      for (let i = 0; i < 120; i++) {
        if (i % 30 === 0) bus.emit('boost', { source: 'gate', dv: 6 });
        r.update(pose, car, DT, { boostEnv: 1, airborne: true, gap: true });
        max = Math.max(max, cam.fov);
      }
      if (on) expect(max).toBeGreaterThan(CAMERA.fov.base + 15);
      else expect(max).toBe(CAMERA.fov.base);
    }
  });

  it('OFF also drops the boost dolly and the gap-flight pull-back (camera as without boost)', () => {
    const a = rig(60);
    const b = rig(60);
    a.r.fovFx = false;
    b.r.fovFx = false;
    for (let i = 0; i < 90; i++) {
      a.r.update(pose, a.car, DT, { boostEnv: 1, airborne: true, gap: true });
      b.r.update(pose, b.car, DT, { boostEnv: 0, airborne: true, gap: false });
    }
    expect(a.cam.position.distanceTo(b.cam.position)).toBeLessThan(1e-6);
    // with the effects ON the boost / gap camera is clearly elsewhere
    const c = rig(60);
    for (let i = 0; i < 90; i++) c.r.update(pose, c.car, DT, { boostEnv: 1, airborne: true, gap: true });
    expect(c.cam.position.distanceTo(b.cam.position)).toBeGreaterThan(1);
  });

  it('turning it OFF mid-boost snaps back to base at once', () => {
    const { cam, r, car } = rig(70);
    for (let i = 0; i < 60; i++) r.update(pose, car, DT, { boostEnv: 1 });
    expect(cam.fov).toBeGreaterThan(CAMERA.fov.base + 10);
    r.fovFx = false;
    expect(cam.fov).toBe(CAMERA.fov.base);
    expect(r.fovKick).toBe(0);
  });
});

describe('settings: speed lines', () => {
  it('ON shows the overlay at speed / boost, OFF hides it at once and keeps it hidden', () => {
    const sl = new SpeedLines();
    sl.update(70, 1, DT, 1.6);
    expect(sl.visible).toBe(true);
    sl.enabled = false;
    expect(sl.visible).toBe(false);
    sl.kick();
    for (let i = 0; i < 10; i++) sl.update(70, 1, DT, 1.6);
    expect(sl.visible).toBe(false);
    expect(sl.intensity).toBe(0);
    sl.enabled = true;
    sl.update(70, 1, DT, 1.6);
    expect(sl.visible).toBe(true);
  });
});
