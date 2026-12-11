// Camera FOV kick / dolly / shake wiring (SPEC 6.2 / 6.3). Three.js math only (no WebGL).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CameraRig } from '../src/camera/CameraRig';
import { CAMERA } from '../src/config/camera';
import { SHAKE } from '../src/config/fx';
import { EventBus } from '../src/core/EventBus';
import { createCarState, resetCarState } from '../src/physics/CarPhysics';
import type { RenderPose } from '../src/render/CarView';

function setup(speed: number) {
  const cam = new THREE.PerspectiveCamera(CAMERA.fov.base, 16 / 9, CAMERA.near, CAMERA.far);
  const rig = new CameraRig(cam);
  const bus = new EventBus();
  rig.subscribe(bus);
  const car = createCarState();
  resetCarState(car, 0, 0, 0, speed);
  const pose: RenderPose = { x: 0, z: 0, heading: 0, y: 0, pitch: 0, bank: 0 };
  rig.snap(pose);
  return { cam, rig, bus, car, pose };
}

describe('CameraRig FOV kick (SPEC 6.2)', () => {
  it('gate: FOV jumps by up to ~KICK, decays with KICK_TAU and stays ≤ FOV_MAX', () => {
    const { cam, rig, bus, car, pose } = setup(40);
    const dt = 1 / 60;
    for (let i = 0; i < 300; i++) rig.update(pose, car, dt, { boostEnv: 0 }); // settle
    const base = cam.fov;
    bus.emit('boost', { source: 'gate', dv: 6 });
    expect(rig.fovKick).toBe(CAMERA.fov.kick.gate);
    let peak = base;
    for (let i = 0; i < 21; i++) {
      rig.update(pose, car, dt, { boostEnv: 0 });
      peak = Math.max(peak, cam.fov);
    }
    // after 0.35 s the kick is down to 1/e
    expect(rig.fovKick).toBeCloseTo(CAMERA.fov.kick.gate * Math.exp(-21 * dt / CAMERA.fov.kickTau), 6);
    expect(peak - base).toBeGreaterThan(3);
    expect(peak - base).toBeLessThanOrEqual(CAMERA.fov.kick.gate);
    for (let i = 0; i < 180; i++) rig.update(pose, car, dt, { boostEnv: 0 });
    expect(cam.fov).toBeCloseTo(base, 1);
  });

  it('full boost + every kick at top speed never exceeds FOV_MAX', () => {
    const { cam, rig, bus, car, pose } = setup(75);
    car.drifting = true;
    for (let i = 0; i < 120; i++) {
      bus.emit('boost', { source: 'gate', dv: 6 });
      bus.emit('boost', { source: 'mt3', dv: 6 });
      rig.update(pose, car, 1 / 60, { boostEnv: 1 });
      expect(cam.fov).toBeLessThanOrEqual(CAMERA.fov.max + 1e-9);
    }
  });

  it('snap (retry) clears kick and shake', () => {
    const { rig, bus, pose } = setup(40);
    bus.emit('boost', { source: 'gate', dv: 6 });
    bus.emit('contact', { kind: 'traffic', sev: 1, x: 0, y: 0, z: 0 });
    expect(rig.shake.trauma).toBeCloseTo(SHAKE.TRAFFIC_BASE + SHAKE.TRAFFIC_SEV + SHAKE.GATE, 9);
    rig.snap(pose);
    expect(rig.fovKick).toBe(0);
    expect(rig.shake.trauma).toBe(0);
  });
});

describe('CameraRig shake sources (SPEC 6.3)', () => {
  it('contact / boost events add trauma, scraping holds a floor', () => {
    const { rig, bus, car, pose } = setup(30);
    bus.emit('contact', { kind: 'wall', sev: 0.5, x: 0, y: 0, z: 0 });
    expect(rig.shake.trauma).toBeCloseTo(SHAKE.WALL_BASE + SHAKE.WALL_SEV * 0.5, 9);
    rig.shake.reset();
    bus.emit('boost', { source: 'mt2', dv: 4 });
    expect(rig.shake.trauma).toBeCloseTo(SHAKE.MT2, 9);
    bus.emit('boost', { source: 'mt1', dv: 2.5 });
    expect(rig.shake.trauma).toBeCloseTo(SHAKE.MT2, 9);
    rig.shake.reset();
    for (let i = 0; i < 120; i++) rig.update(pose, car, 1 / 60, { boostEnv: 0, scraping: true });
    expect(rig.shake.trauma).toBeGreaterThan(SHAKE.SCRAPE_FLOOR - SHAKE.DECAY / 60 - 1e-9);
  });
});

describe('CameraRig boost dolly (SPEC 6.2)', () => {
  it('boost moves the camera lower and further back', () => {
    const a = setup(40);
    const b = setup(40);
    for (let i = 0; i < 600; i++) {
      a.rig.update(a.pose, a.car, 1 / 60, { boostEnv: 0 });
      b.rig.update(b.pose, b.car, 1 / 60, { boostEnv: 1 });
    }
    // heading 0 → behind = −z
    expect(b.cam.position.z).toBeLessThan(a.cam.position.z - CAMERA.dolly.back * 0.9);
    expect(b.cam.position.y).toBeLessThan(a.cam.position.y - CAMERA.dolly.drop * 0.9);
  });
});
