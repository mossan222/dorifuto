// First-person view: the drift-button hop never bounces the camera (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.6).
// The body gets no hop in the cockpit view (CarView driftHopY), so the eye and the interior / bonnet keep
// their relative position; the chase view keeps the full hop.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CockpitCam, type CockpitFrame } from '../src/camera/CockpitCam';
import { Shake } from '../src/camera/Shake';
import { CAR_VIEW, driftHopY, type CarViewMode, type RenderPose } from '../src/render/CarView';
import { createCarState, resetCarState } from '../src/physics/CarPhysics';

const DT = 1 / 60;

/** root (pose + hop, as CarView.sync places it) → body (the sprung body the eye rides on). */
function rig(): { root: THREE.Group; body: THREE.Object3D } {
  const root = new THREE.Group();
  root.rotation.order = 'YXZ';
  const body = new THREE.Object3D();
  body.position.set(0, 0.35, 0);
  root.add(body);
  return { root, body };
}

/** Drive the cockpit camera through one drift-button press; returns camera y and the eye in body space. */
function pressFrames(mode: CarViewMode): { camY: number[]; eyeLocal: THREE.Vector3[]; rootY: number[] } {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  const cc = new CockpitCam(camera);
  const { root, body } = rig();
  const car = createCarState();
  resetCarState(car, 0, 0, 0, 30);
  const pose: RenderPose = { x: 0, z: 0, heading: 0, y: 5, pitch: 0, bank: 0 };
  const frame: CockpitFrame = {
    body,
    style: 'sport',
    pose,
    car,
    realDt: DT,
    fx: { boostEnv: 0 },
    roadPsi: null,
    aspect: 16 / 9,
    viewportH: 720,
    bodyPitch: 0,
    bodyRoll: 0,
    airPitch: 0,
    shake: new Shake(),
    shakeScale: 1,
    kickFov: 0,
    arrive: 0,
  };
  const camY: number[] = [];
  const eyeLocal: THREE.Vector3[] = [];
  const rootY: number[] = [];
  for (let age = 0; age <= CAR_VIEW.hopTime + 3 * DT; age += DT / 4) {
    car.pressAge = age;
    root.position.set(pose.x, pose.y + driftHopY(car.pressAge, mode), pose.z);
    root.rotation.set(pose.pitch, pose.heading, pose.bank);
    cc.update(frame);
    rootY.push(root.position.y);
    camY.push(camera.position.y);
    eyeLocal.push(body.worldToLocal(camera.position.clone()));
  }
  return { camY, eyeLocal, rootY };
}

const spread = (v: number[]) => Math.max(...v) - Math.min(...v);

describe('cockpit: drift-button hop (first person)', () => {
  it('driftHopY: full hop in the chase view (unchanged), 0 in the cockpit view', () => {
    const mid = CAR_VIEW.hopTime / 2;
    expect(driftHopY(mid, 'chase')).toBeCloseTo(CAR_VIEW.hopHeight, 9);
    expect(driftHopY(mid, 'cockpit')).toBe(0);
    expect(driftHopY(CAR_VIEW.hopTime, 'chase')).toBe(0);
    expect(driftHopY(99, 'chase')).toBe(0); // idle
    for (let a = 0; a < CAR_VIEW.hopTime; a += 0.01) {
      expect(driftHopY(a, 'chase')).toBeCloseTo(CAR_VIEW.hopHeight * Math.sin((Math.PI * a) / CAR_VIEW.hopTime), 12);
    }
  });

  it('camera y stays put through the whole hop in the cockpit view', () => {
    const r = pressFrames('cockpit');
    expect(spread(r.rootY)).toBe(0);
    expect(spread(r.camY)).toBeLessThan(1e-9);
  });

  it('the eye keeps its place against the body (interior / bonnet do not shift)', () => {
    const r = pressFrames('cockpit');
    const first = r.eyeLocal[0];
    for (const p of r.eyeLocal) expect(p.distanceTo(first)).toBeLessThan(1e-9);
  });

  it('control: with the chase-view hop on the body the cockpit eye would bounce by the full hop', () => {
    const r = pressFrames('chase');
    expect(spread(r.camY)).toBeGreaterThan(CAR_VIEW.hopHeight * 0.95);
  });
});
