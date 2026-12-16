// Replay cameras on the three.js camera (docs/SPEC_REPLAY_AND_PHOTO.md 2.6): AUTO / CHASE / COCKPIT / TV /
// CINEMA / HELI. CHASE and COCKPIT stay with the CameraDirector; the others are computed by the pure shots
// (replayShots.ts, guarded by cameraGuard.ts) and written over the director's camera every frame.
import * as THREE from 'three';
import { REPLAY, type ReplayCamKind } from '../config/replay';
import type { CourseDef } from '../courses/CourseTypes';
import type { Track } from '../physics/track/Track';
import type { HeightFn } from './cameraClearance';
import { buildGuardEnv, type GuardEnv } from './cameraGuard';
import type { CameraView } from './CameraDirector';
import { AutoDirector, CinemaShot, createShot, heliAvailable, HeliShot, pickStation, planTrackside, tvShot, type AutoShotKind, type Shot, type ShotCar, type TracksidePlan, type TracksideStation } from './replayShots';

const UP = new THREE.Vector3(0, 1, 0);
const pos = new THREE.Vector3();
const look = new THREE.Vector3();
const m4 = new THREE.Matrix4();

interface CourseCams {
  env: GuardEnv;
  plan: TracksidePlan;
}

const cache = new Map<string, CourseCams>();

/** Guard env + TV plan of a course (built once per course id / version). */
export function courseCams(course: CourseDef, track: Track, ground: HeightFn | null): CourseCams {
  const key = `${course.id}@${course.version}`;
  let c = cache.get(key);
  if (!c) {
    const env = buildGuardEnv(course, track, ground);
    c = { env, plan: planTrackside(env, course) };
    cache.set(key, c);
  }
  return c;
}

export class ReplayCamera {
  kind: ReplayCamKind = 'auto';
  private cams: CourseCams | null = null;
  private readonly cinema = new CinemaShot();
  private readonly heli = new HeliShot();
  private readonly auto = new AutoDirector();
  private station: TracksideStation | null = null;
  private readonly shot: Shot = createShot();
  private readonly last = new THREE.Vector3();
  private hasLast = false;
  /** The shot kind on screen now (AUTO resolves to one of the others). */
  shown: AutoShotKind | 'cockpit' = 'chase';
  /** The last frame was a cut (new shot / guard jump). */
  cut = false;

  setCourse(course: CourseDef, track: Track, ground: HeightFn | null): void {
    this.cams = courseCams(course, track, ground);
    this.reset();
  }

  reset(): void {
    this.cinema.reset();
    this.heli.reset();
    this.auto.reset();
    this.station = null;
    this.hasLast = false;
  }

  setKind(k: ReplayCamKind): void {
    if (k === this.kind) return;
    this.kind = k;
    this.reset();
  }

  /** Meshes for the director: the cockpit only for the COCKPIT camera. */
  get meshView(): CameraView {
    return this.kind === 'cockpit' ? 'cockpit' : 'chase';
  }

  /** Events from the run (AUTO prefers CINEMA for a drift, HELI / TV for a jump). */
  hint(kind: 'drift' | 'jump' | 'contact', car: ShotCar, fogFar: number): void {
    if (this.kind !== 'auto' || !this.cams) return;
    const avail = (k: AutoShotKind) => this.available(k, car, fogFar);
    if (kind === 'drift') this.auto.request('cinema', avail);
    else if (kind === 'jump') this.auto.request(avail('tv') ? 'tv' : 'heli', avail);
    else this.auto.request('chase', avail);
  }

  private available(k: AutoShotKind, car: ShotCar, fogFar: number): boolean {
    const c = this.cams;
    if (!c) return k === 'chase';
    if (k === 'heli') return heliAvailable(c.env, car);
    if (k === 'tv') {
      const st = pickStation(c.plan, c.env.track, car.s, this.station);
      return st !== null && tvShot(st, car, fogFar, createShot()) !== null;
    }
    return true;
  }

  /**
   * This frame's shot (null = leave the director's chase / cockpit camera). `dt`: replay time step for the
   * smoothing and the AUTO clock (0 while paused).
   */
  update(car: ShotCar, dt: number, realDt: number, fogFar: number): Shot | null {
    const c = this.cams;
    this.cut = false;
    if (!c || this.kind === 'chase' || this.kind === 'cockpit') {
      this.shown = this.kind === 'cockpit' ? 'cockpit' : 'chase';
      this.hasLast = false;
      return null;
    }
    let kind: AutoShotKind = this.kind === 'auto' ? this.auto.kind : this.kind;
    if (this.kind === 'auto') {
      const avail = (k: AutoShotKind) => this.available(k, car, fogFar);
      if (this.auto.update(dt, avail)) {
        this.cut = true;
        this.cinema.reset();
        this.heli.reset();
      }
      kind = this.auto.kind;
    }
    let shot: Shot | null = null;
    if (kind === 'tv') {
      const st = pickStation(c.plan, c.env.track, car.s, this.station);
      if (st !== this.station) this.cut = true;
      this.station = st;
      shot = st ? tvShot(st, car, fogFar, this.shot) : null;
      if (!shot) kind = 'cinema'; // no station sees the car: the side follow instead
    }
    if (kind === 'heli' && !heliAvailable(c.env, car)) kind = 'cinema';
    if (kind === 'cinema') shot = this.cinema.update(c.env, car, Math.max(dt, realDt * 0.05), this.shot);
    else if (kind === 'heli') shot = this.heli.update(c.env, car, Math.max(dt, realDt * 0.05), fogFar, this.shot);
    if (kind !== this.shown) this.cut = true;
    this.shown = kind;
    if (kind === 'chase') {
      this.hasLast = false;
      return null;
    }
    if (shot && this.hasLast && Math.hypot(shot.x - this.last.x, shot.y - this.last.y, shot.z - this.last.z) > REPLAY.GUARD.CUT_JUMP) this.cut = true;
    if (shot) {
      this.last.set(shot.x, shot.y, shot.z);
      this.hasLast = true;
    }
    return shot;
  }

  /** Write a shot to the camera. */
  static apply(camera: THREE.PerspectiveCamera, s: Shot): void {
    pos.set(s.x, s.y, s.z);
    look.set(s.lx, s.ly, s.lz);
    camera.position.copy(pos);
    m4.lookAt(pos, look, UP);
    camera.quaternion.setFromRotationMatrix(m4);
    if (Math.abs(camera.fov - s.fov) > 1e-6) {
      camera.fov = s.fov;
      camera.updateProjectionMatrix();
    }
  }
}
