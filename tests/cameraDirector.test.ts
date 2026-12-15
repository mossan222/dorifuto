// Camera director (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.1 / 3 / 6.1): the intro lands exactly on the live
// chase / cockpit camera at GO, view switches (crossfade or cut), pause, intro off; and the saved view
// setting (SaveStore → applySettings → director). Three.js math only (no WebGL).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CameraDirector, type CameraPhase, type CameraView, type DirectorFrame } from '../src/camera/CameraDirector';
import type { IntroEnv } from '../src/camera/introPath';
import { CAMERA } from '../src/config/camera';
import { COCKPIT } from '../src/config/cockpit';
import { INTRO } from '../src/config/introCam';
import { EventBus } from '../src/core/EventBus';
import { applySettings, type SettingsTargets } from '../src/core/settingsApply';
import { createCarState, resetCarState } from '../src/physics/CarPhysics';
import type { RenderPose } from '../src/render/CarView';
import { DEFAULT_SETTINGS, SAVE_KEY, SaveStore, type StorageLike } from '../src/save/SaveStore';
import { nextCameraView } from '../src/ui/SettingsMenu';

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

function setup(view: CameraView, intro = true) {
  const cam = new THREE.PerspectiveCamera(CAMERA.fov.base, 16 / 9, CAMERA.near, CAMERA.far);
  const log: string[] = [];
  const d = new CameraDirector(cam, {
    setMeshMode: (v) => log.push(`mesh ${v}`),
    capture: (s) => log.push(`fade ${s}`),
  });
  d.subscribe(new EventBus());
  d.view = view;
  d.introEnabled = intro;
  const pose: RenderPose = { x: 3, z: -2, heading: 0.4, y: 1.5, pitch: 0, bank: 0 };
  const car = createCarState();
  resetCarState(car, pose.x, pose.z, pose.heading, 0);
  const body = new THREE.Group();
  body.position.set(pose.x, pose.y, pose.z);
  body.rotation.set(0, pose.heading, 0, 'YXZ');
  body.updateMatrixWorld(true);
  const surface = () => pose.y;
  const env: IntroEnv = {
    x: pose.x,
    y: pose.y,
    z: pose.z,
    heading: pose.heading,
    s0: 0,
    d0: 0,
    project: (x, z) => {
      // road along the heading: s forward, d to the right (−X car-local)
      const dx = x - pose.x;
      const dz = z - pose.z;
      return { s: dx * Math.sin(pose.heading) + dz * Math.cos(pose.heading), d: -(dx * Math.cos(pose.heading) - dz * Math.sin(pose.heading)) };
    },
    wallLeft: () => -12,
    wallRight: () => 12,
    surface,
    ground: null,
    obstacles: [],
  };
  const frame = (phase: CameraPhase): DirectorFrame => ({
    phase,
    pose,
    car,
    realDt: DT,
    fx: { boostEnv: 0 },
    surface,
    ground: null,
    body,
    style: 'sport',
    bodyPitch: 0,
    bodyRoll: 0,
    airPitch: 0,
    hop: 0,
    roadPsi: null,
    aspect: 16 / 9,
    viewportH: 720,
  });
  d.snap(pose, surface);
  return { cam, d, log, env, frame, pose, surface };
}

/** Run READY with the intro (or the countdown without it) for the full 1.35 s, then one PLAYING frame. */
function runStart(s: ReturnType<typeof setup>, kind: 'full' | 'short' = 'full'): void {
  s.d.beginIntro(kind, s.env);
  let t = 0;
  while (t < INTRO.T - 1e-9) {
    s.d.setIntroClock(t);
    s.d.update(s.frame('ready'));
    t += DT;
  }
  s.d.update(s.frame('playing')); // GO
}

function expectSame(a: THREE.PerspectiveCamera, b: THREE.PerspectiveCamera): void {
  expect(a.position.distanceTo(b.position)).toBeLessThan(1e-6);
  expect(a.quaternion.angleTo(b.quaternion)).toBeLessThan(1e-6);
  expect(Math.abs(a.fov - b.fov)).toBeLessThan(1e-6);
}

describe('intro → live view at GO (3.1)', () => {
  for (const view of ['chase', 'cockpit'] as const) {
    for (const kind of ['full', 'short'] as const) {
      it(`${view} / ${kind}: the GO frame is exactly the live ${view} camera (no jump)`, () => {
        const a = setup(view, true);
        const b = setup(view, false); // no intro: the live view all along
        runStart(a, kind);
        runStart(b, kind);
        expectSame(a.cam, b.cam);
        expect(a.d.cockpitShown).toBe(view === 'cockpit');
      });
    }
  }

  it('chase: at q = 1 (end of READY) the blend weight is 1 — the chase rig output itself', () => {
    const a = setup('chase');
    const b = setup('chase', false);
    a.d.beginIntro('full', a.env);
    a.d.setIntroClock(INTRO.T);
    a.d.update(a.frame('ready'));
    b.d.update(b.frame('ready'));
    expectSame(a.cam, b.cam);
  });

  it('starts in front of the car looking back at it ("3": the front mask)', () => {
    const s = setup('chase');
    s.d.beginIntro('full', s.env);
    s.d.setIntroClock(0);
    s.d.update(s.frame('ready'));
    const fwd = new THREE.Vector3(Math.sin(s.pose.heading), 0, Math.cos(s.pose.heading));
    const rel = s.cam.position.clone().sub(new THREE.Vector3(s.pose.x, s.pose.y, s.pose.z));
    expect(rel.dot(fwd)).toBeGreaterThan(4); // ahead of the car
    const look = new THREE.Vector3(0, 0, -1).applyQuaternion(s.cam.quaternion);
    expect(look.dot(fwd)).toBeLessThan(-0.8); // looking back at the grille
    expect(s.cam.fov).toBeCloseTo(INTRO.FOV_A, 6);
  });

  it('cockpit: outside until q 0.78, then one 0.18 s snapshot crossfade with the switch to the interior', () => {
    const s = setup('cockpit');
    s.log.length = 0;
    s.d.beginIntro('full', s.env);
    let switchedAt = -1;
    for (let t = 0; t < INTRO.T; t += DT) {
      s.d.setIntroClock(t);
      s.d.update(s.frame('ready'));
      if (switchedAt < 0 && s.d.cockpitShown) switchedAt = t;
    }
    expect(switchedAt).toBeGreaterThanOrEqual(INTRO.C_END * INTRO.T - 1e-9);
    expect(switchedAt).toBeLessThan(INTRO.C_END * INTRO.T + DT + 1e-9);
    // the snapshot is taken before the meshes switch (outside picture, then the interior)
    expect(s.log).toEqual([`fade ${INTRO.FADE}`, 'mesh cockpit']);
  });

  it('pause in READY: the intro clock stops and so does the camera', () => {
    const s = setup('chase');
    s.d.beginIntro('full', s.env);
    s.d.setIntroClock(0.6);
    s.d.update(s.frame('ready'));
    const p = s.cam.position.clone();
    const q = s.cam.quaternion.clone();
    for (let i = 0; i < 30; i++) s.d.update(s.frame('ready')); // clock not advanced (PAUSED over READY)
    expect(s.cam.position.distanceTo(p)).toBeLessThan(1e-9);
    expect(s.cam.quaternion.angleTo(q)).toBeLessThan(1e-9);
  });

  it('intro off: no path; the cockpit view is there at once (a cut after the snap, no fade)', () => {
    const s = setup('cockpit', false);
    s.log.length = 0;
    s.d.beginIntro('full', s.env);
    expect(s.d.introPlan).toBeNull();
    s.d.update(s.frame('ready'));
    expect(s.log).toEqual(['mesh cockpit']);
  });

  it('V during READY changes the target; GO lands on the new view', () => {
    const a = setup('chase');
    const b = setup('cockpit', false);
    a.d.beginIntro('full', a.env);
    let t = 0;
    for (; t < 0.4; t += DT) {
      a.d.setIntroClock(t);
      a.d.update(a.frame('ready'));
      b.d.update(b.frame('ready'));
    }
    a.d.view = 'cockpit';
    expect(a.d.introPlan?.target).toBe('cockpit');
    for (; t < INTRO.T - 1e-9; t += DT) {
      a.d.setIntroClock(t);
      a.d.update(a.frame('ready'));
      b.d.update(b.frame('ready'));
    }
    a.d.update(a.frame('playing'));
    b.d.update(b.frame('playing'));
    expectSame(a.cam, b.cam);
  });
});

describe('view rules per state (2.1)', () => {
  it('V while racing: 0.12 s crossfade, then the other view', () => {
    const s = setup('chase', false);
    s.d.update(s.frame('playing'));
    s.log.length = 0;
    s.d.view = 'cockpit';
    s.d.update(s.frame('playing'));
    expect(s.log).toEqual([`fade ${COCKPIT.FADE_SWITCH}`, 'mesh cockpit']);
    expect(s.d.cockpitShown).toBe(true);
  });

  it('cockpit → crash / course-out: a hard cut to the chase camera (frozen on a course-out)', () => {
    const s = setup('cockpit', false);
    s.d.update(s.frame('playing'));
    s.log.length = 0;
    s.d.freeze();
    s.d.update(s.frame('wrecked'));
    expect(s.log).toEqual(['mesh chase']);
    expect(s.d.chase.isFrozen).toBe(true);
    expect(s.d.cockpitShown).toBe(false);
  });

  it('cockpit → goal: crossfade out to the chase camera; menus are chase', () => {
    const s = setup('cockpit', false);
    s.d.update(s.frame('playing'));
    s.log.length = 0;
    s.d.update(s.frame('finish'));
    expect(s.log).toEqual([`fade ${COCKPIT.FADE_FINISH}`, 'mesh chase']);
    s.d.update(s.frame('menu'));
    expect(s.d.cockpitShown).toBe(false);
  });

  it('retry from the cockpit: the next READY cuts outside for the intro (no fade)', () => {
    const s = setup('cockpit');
    s.d.update(s.frame('playing'));
    s.d.snap(s.pose, s.surface);
    s.log.length = 0;
    s.d.beginIntro('short', s.env);
    s.d.setIntroClock(0);
    s.d.update(s.frame('ready'));
    expect(s.log).toEqual(['mesh chase']);
  });
});

describe('view setting is saved (2.10)', () => {
  it('cameraView defaults to chase, round-trips, bad values fall back; introCam defaults ON', () => {
    const st = new MemStorage();
    const s = new SaveStore(st);
    expect(s.getSettings().cameraView).toBe('chase');
    expect(DEFAULT_SETTINGS.introCam).toBe(true);
    s.setSettings({ cameraView: 'cockpit', introCam: false });
    const re = new SaveStore(st);
    expect(re.getSettings().cameraView).toBe('cockpit');
    expect(re.getSettings().introCam).toBe(false);
    expect(JSON.parse(st.map.get(SAVE_KEY)!).settings.cameraView).toBe('cockpit');
    for (const bad of ['fpv', 1, null, {}]) {
      const b = new MemStorage();
      b.map.set(SAVE_KEY, JSON.stringify({ version: 2, records: {}, settings: { cameraView: bad, volume: 0.5 } }));
      const g = new SaveStore(b).getSettings();
      expect(g.cameraView).toBe('chase');
      expect(g.volume).toBe(0.5);
    }
  });

  it('the settings menu choice cycles both ways', () => {
    expect(nextCameraView('chase', 1)).toBe('cockpit');
    expect(nextCameraView('cockpit', 1)).toBe('chase');
    expect(nextCameraView('chase', -1)).toBe('cockpit');
  });

  it('applySettings reaches the director (view + intro); a V press saves the switch', () => {
    const s = setup('chase', true);
    const st = new MemStorage();
    const store = new SaveStore(st);
    const t: SettingsTargets = {
      camera: s.d,
      speedLines: { enabled: true },
      setShowGhost: () => {},
      setTopGhost: () => {},
      setCameraView: (v) => (s.d.view = v),
      setIntroCam: (on) => (s.d.introEnabled = on),
    };
    applySettings(store.getSettings(), t);
    expect(s.d.view).toBe('chase');
    // what Game.toggleView does: save the other view, apply the saved settings
    store.setSettings({ cameraView: s.d.view === 'cockpit' ? 'chase' : 'cockpit', introCam: false });
    applySettings(store.getSettings(), t);
    expect(s.d.view).toBe('cockpit');
    expect(s.d.introEnabled).toBe(false);
    expect(new SaveStore(st).getSettings().cameraView).toBe('cockpit');
  });
});
