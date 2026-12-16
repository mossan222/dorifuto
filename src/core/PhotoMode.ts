// Photo mode (docs/SPEC_REPLAY_AND_PHOTO.md 3): over a replay or a paused solo run. Not a state — like the
// settings modal it takes the keys while open (Game.frame) and the world stands still (simDt 0). The orbit
// camera goes round the car (photoOrbit.ts) through the common guard (pull mode, low ground clearance);
// the HUD, touch UI, ghosts, name tags, speed lines and mirror step aside; the weather can be switched for
// the shot (uniforms only) and comes back on leaving; the PNG is the clean frame + the watermark.
import * as THREE from 'three';
import { guardCamera } from '../camera/cameraGuard';
import type { CameraView } from '../camera/CameraDirector';
import { PhotoOrbit } from '../camera/photoOrbit';
import { courseCams } from '../camera/ReplayCamera';
import { PHOTO } from '../config/photo';
import { nextWeather } from '../render/weather/weatherEnv';
import type { Weather } from '../config/weather';
import { canShareFile, canvasToBlob, capturePhoto, downloadBlob, photoFileName } from '../ui/photoCapture';
import { PhotoUi } from '../ui/PhotoUi';
import { watermarkInfo, type WatermarkSubject } from '../ui/watermark';
import type { Game } from './Game';
import type { Input } from './Input';

const look = { x: 0, y: 0, z: 0 };
const cam = { x: 0, y: 0, z: 0 };
const car = { x: 0, y: 0, z: 0 };
const UP = new THREE.Vector3(0, 1, 0);
const vPos = new THREE.Vector3();
const vLook = new THREE.Vector3();
const m4 = new THREE.Matrix4();

export class PhotoMode {
  private readonly orbit = new PhotoOrbit();
  private readonly ui: PhotoUi;
  private subject: WatermarkSubject = { origin: 'pause', timeMs: null };
  private prevForced: CameraView | null = null;
  private weather: Weather = 'clear';
  private blob: Blob | null = null;
  private url: string | null = null;
  private fileName = 'photo.png';
  private busy = false;

  constructor(
    private readonly g: Game,
    ui: HTMLElement,
  ) {
    this.ui = new PhotoUi(ui, {
      exit: () => this.exit(),
      shutter: () => this.shutter(),
      weather: (w) => this.setWeather(w),
      watermark: () => this.toggleWatermark(),
      rotate: (dx, dy) => this.orbit.rotate(dx, dy),
      zoom: (w) => this.orbit.zoom(w),
      pinch: (s) => this.orbit.pinch(s),
      lift: (m) => this.orbit.liftBy(m),
      setFov: (d) => this.orbit.setFov(d),
      fovBy: (d) => this.orbit.fovBy(d),
      reset: () => this.orbit.reset(),
      save: () => this.save(),
      share: () => this.share(),
    });
  }

  get open(): boolean {
    return this.ui.open;
  }

  /** Enter from a replay (its run) or the pause menu (the course name only). */
  enter(subject: WatermarkSubject): void {
    if (this.open) return;
    const g = this.g;
    this.subject = subject;
    const p = g.pose;
    car.x = p.x;
    car.y = p.y;
    car.z = p.z;
    const c = g.renderer.camera;
    this.orbit.init(c.position, car, c.fov);
    this.prevForced = g.director.forced;
    g.director.forced = 'chase';
    g.renderer.clean = true;
    g.hud.setPhoto(true);
    g.input.releaseTouch();
    this.weather = g.currentWeather;
    this.ui.show(this.weather, g.save.getSettings().photoWatermark, c.fov);
  }

  exit(): void {
    if (!this.open) return;
    const g = this.g;
    this.ui.hide();
    this.dropShot();
    g.setPhotoWeather(null);
    g.director.forced = this.prevForced;
    g.director.markExternal();
    g.renderer.clean = false;
    g.hud.setPhoto(false);
    g.photoClosed();
  }

  private setWeather(w: Weather): void {
    this.weather = w;
    this.g.setPhotoWeather(w);
    this.ui.setWeather(w);
  }

  private toggleWatermark(): void {
    const on = !this.g.save.getSettings().photoWatermark;
    this.g.save.setSettings({ photoWatermark: on });
    this.ui.setWatermark(on);
  }

  /** Keys while open (Game.frame hands them over, like a modal). */
  handle(input: Input, realDt: number): void {
    if (input.wasPressed('Escape') || input.wasPressed(PHOTO.KEY)) {
      if (this.ui.sheetOpen) this.ui.closeSheet();
      else this.exit();
      return;
    }
    if (input.wasPressed('Enter') || input.wasPressed('NumpadEnter')) this.shutter();
    if (input.wasPressed('KeyH')) this.ui.toggleUi();
    if (input.wasPressed('KeyT')) this.setWeather(nextWeather(this.weather));
    if (input.wasPressed('KeyR')) this.orbit.reset();
    const o = PHOTO.ORBIT;
    if (input.isHeld('KeyQ')) this.orbit.liftBy(-o.KEY_LIFT * realDt);
    if (input.isHeld('KeyE')) this.orbit.liftBy(o.KEY_LIFT * realDt);
    if (input.isHeld('BracketLeft')) this.orbit.fovBy(-o.KEY_FOV * realDt);
    if (input.isHeld('BracketRight')) this.orbit.fovBy(o.KEY_FOV * realDt);
    const rot = 300 * realDt;
    if (input.isHeld('ArrowLeft') || input.isHeld('KeyA')) this.orbit.rotate(-rot, 0);
    if (input.isHeld('ArrowRight') || input.isHeld('KeyD')) this.orbit.rotate(rot, 0);
    if (input.isHeld('ArrowUp') || input.isHeld('KeyW')) this.orbit.rotate(0, rot);
    if (input.isHeld('ArrowDown') || input.isHeld('KeyS')) this.orbit.rotate(0, -rot);
  }

  /** The orbit camera over whatever the director / replay camera did (Game.updateCamera). */
  applyCamera(realDt: number): void {
    const g = this.g;
    this.orbit.update(realDt);
    this.ui.tick(realDt);
    this.ui.syncFov(this.orbit.cur.fov);
    const p = g.pose;
    car.x = p.x;
    car.y = p.y;
    car.z = p.z;
    this.orbit.place(car, look, cam);
    const sim = g.sim;
    const env = courseCams(g.course, sim.track, g.courseView?.groundAt ?? null).env;
    guardCamera(env, cam, { target: look, hintS: sim.tracker.s, minClear: PHOTO.ORBIT.MIN_CLEAR, pull: true });
    const c = g.renderer.camera;
    vPos.set(cam.x, cam.y, cam.z);
    vLook.set(look.x, look.y, look.z);
    c.position.copy(vPos);
    m4.lookAt(vPos, vLook, UP);
    c.quaternion.setFromRotationMatrix(m4);
    const fov = this.orbit.cur.fov;
    if (Math.abs(c.fov - fov) > 1e-6) {
      c.fov = fov;
      c.updateProjectionMatrix();
    }
    g.director.markExternal();
  }

  private dropShot(): void {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    this.blob = null;
  }

  /** Shutter: the clean frame now (same task as its render), watermark, then the preview sheet. */
  private shutter(): void {
    if (this.busy || this.ui.sheetOpen) return;
    const g = this.g;
    const wm = g.save.getSettings().photoWatermark ? watermarkInfo(g.course.name, this.subject) : false;
    const canvas = capturePhoto(g.renderer, wm);
    this.ui.flash();
    g.audio?.sfx.shutter();
    if (!canvas) return;
    this.busy = true;
    this.fileName = photoFileName(g.course.id, new Date());
    void canvasToBlob(canvas).then((b) => {
      this.busy = false;
      if (!b || !this.open) return;
      this.dropShot();
      this.blob = b;
      this.url = URL.createObjectURL(b);
      this.ui.showSheet(this.url, canShareFile(this.file()));
    });
  }

  private file(): File | null {
    return this.blob ? new File([this.blob], this.fileName, { type: 'image/png' }) : null;
  }

  /** PC: download; phones: the share sheet (画像を保存) when it takes files, else long-press the preview. */
  private save(): void {
    const b = this.blob;
    if (!b) return;
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const f = this.file();
    if (coarse && canShareFile(f)) {
      navigator.share({ files: [f] }).catch(() => {});
      return;
    }
    if (coarse && /iP(hone|ad|od)/.test(navigator.userAgent)) {
      this.ui.setSheetNote('画像を長押しして「写真に保存」してください');
      return;
    }
    downloadBlob(b, this.fileName);
    this.ui.setSheetNote(`保存しました（${this.fileName}）`);
  }

  private share(): void {
    const f = this.file();
    if (canShareFile(f)) navigator.share({ files: [f] }).catch(() => {});
  }
}
