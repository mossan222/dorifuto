// Apply the saved settings (SPEC 5.6, TASKS 4-9) to what they drive. Kept apart from Game so the whole
// route — saved value → camera / speed lines / sound / ghosts — is testable without WebGL or the DOM
// (tests/settings.test.ts). Every field is applied on every call (idempotent), so a change in the
// settings menu, the G key or the load at boot all go through the same path.
import type { CameraViewSetting, Settings } from '../save/SaveStore';

export interface SettingsTargets {
  /** Master volume 0..1 (AudioEngine.setVolume; absent when Web Audio is unavailable). */
  setVolume?(v: number): void;
  /** CameraRig: shake amount 0..1 and the FOV / camera-pull effects. */
  camera: { shakeScale: number; fovFx: boolean };
  /** SpeedLines overlay on / off. */
  speedLines: { enabled: boolean };
  /** PB ghost on / off. */
  setShowGhost(on: boolean): void;
  /** Online #1 ghost on / off (SPEC 15.11). */
  setTopGhost(on: boolean): void;
  /** v1.6 driving view (chase / cockpit) and the start intro (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.10). */
  setCameraView?(v: CameraViewSetting): void;
  setIntroCam?(on: boolean): void;
  /** v1.7 weather (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.1) and the cockpit rear view (2). */
  setWeather?(w: Settings['weather']): void;
  setRearView?(v: Settings['rearView']): void;
}

export function applySettings(s: Settings, t: SettingsTargets): void {
  t.setVolume?.(s.volume);
  t.camera.shakeScale = s.shake;
  t.camera.fovFx = s.fovFx;
  t.speedLines.enabled = s.speedLines;
  t.setShowGhost(s.showGhost);
  t.setTopGhost(s.topGhost);
  t.setCameraView?.(s.cameraView);
  t.setIntroCam?.(s.introCam);
  t.setWeather?.(s.weather);
  t.setRearView?.(s.rearView);
}
