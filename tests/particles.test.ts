// Particle pool (SPEC 6.6): capacity, lifetime, game-time update, clear. Three.js objects only.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PARTICLES } from '../src/config/fx';
import { Particles } from '../src/render/fx/Particles';

const RED = new THREE.Color(1, 0, 0);

describe('Particles', () => {
  it('pool of 1024 (v1.4 landing bursts), extra emits are dropped', () => {
    const p = new Particles();
    expect(p.capacity).toBe(PARTICLES.POOL);
    expect(PARTICLES.POOL).toBe(1024);
    for (let i = 0; i < 1500; i++) p.emit(0, 0, 0, 1, 0, 0, 1, 0, RED);
    expect(p.count).toBe(1024);
    p.update(1 / 60);
    expect(p.mesh.count).toBe(1024);
  });

  it('dies after its life; dt = 0 freezes', () => {
    const p = new Particles(16);
    p.emit(0, 0, 0, 0, 0, 0, 0.3, 0, RED);
    p.emit(0, 0, 0, 0, 0, 0, 0.1, 0, RED);
    p.update(0);
    expect(p.count).toBe(2);
    p.update(0.15);
    expect(p.count).toBe(1);
    p.update(0.2);
    expect(p.count).toBe(0);
    expect(p.mesh.visible).toBe(false);
  });

  it('moves with velocity and gravity; the box is stretched along the velocity', () => {
    const p = new Particles(4);
    p.emit(1, 2, 3, 10, 0, 0, 1, 12, RED);
    p.update(0.1);
    const m = new THREE.Matrix4();
    p.mesh.getMatrixAt(0, m);
    const pos = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    m.decompose(pos, q, sc);
    expect(pos.x).toBeCloseTo(2, 5);
    expect(pos.y).toBeCloseTo(2 - 12 * 0.1 * 0.1, 5);
    expect(pos.z).toBeCloseTo(3, 5);
    // local +Z (box length) points along the velocity (10, −1.2, 0)
    const z = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const v = new THREE.Vector3(10, -1.2, 0).normalize();
    expect(z.dot(v)).toBeCloseTo(1, 5);
    expect(m.determinant()).toBeGreaterThan(0);
  });

  it('colour: white at birth, fades to black at the end', () => {
    const p = new Particles(4);
    p.emit(0, 0, 0, 0, 0, 0, 1, 0, RED);
    const c = new THREE.Color();
    p.update(0.001);
    p.mesh.getColorAt(0, c);
    expect(c.g).toBeGreaterThan(0.9);
    p.update(0.5);
    p.mesh.getColorAt(0, c);
    expect(c.r).toBeCloseTo(1, 5);
    expect(c.g).toBeCloseTo(0, 5);
    p.update(0.49);
    p.mesh.getColorAt(0, c);
    expect(c.r).toBeLessThan(0.1);
  });

  it('clear removes everything (retry)', () => {
    const p = new Particles(8);
    for (let i = 0; i < 8; i++) p.emit(0, 0, 0, 0, 0, 0, 1, 0, RED);
    p.update(0.01);
    p.clear();
    expect(p.count).toBe(0);
    expect(p.mesh.count).toBe(0);
    expect(p.mesh.visible).toBe(false);
  });
});
