// Draws the remote cars of a room race (SPEC 16.7) for MpSession: RemoteCarView per racer (slot colour)
// and the name tags. Pose from the interpolated (s, d, h) on the local track: toWorld + ramp / lowered
// deck + flight height, pitch / bank like the own car (6.8 / 11.2). See-through 0.85, 0.3 within
// MP_FADE_NEAR of the own car; ⏳ fades to half; crash: smoke; course-out: sinks and vanishes; goal:
// fades out MP_GOAL_HIDE after the frames stop; disconnected: hidden at once.
import type * as THREE from 'three';
import { MP } from '../../config/mp';
import { sanitizeSkinId } from '../../config/skins';
import type { Game } from '../../core/Game';
import { createTrackPoint } from '../../physics/track/Track';
import { NameTags } from '../../render/NameTags';
import { RemoteCarView } from '../../render/RemoteCarView';
import type { RemoteDraw, RemoteViews } from './MpSession';

const tp = createTrackPoint();
const wp = { x: 0, y: 0, z: 0 };

interface Look {
  view: RemoteCarView;
  fallT: number;
  goalT: number;
  waitK: number;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export class MpViews implements RemoteViews {
  private readonly looks = new Map<string, Look>();
  private readonly tags: NameTags;

  constructor(
    private readonly game: Game,
    ui: HTMLElement,
    private readonly scene: THREE.Scene,
  ) {
    this.tags = new NameTags(ui);
  }

  private look(r: RemoteDraw): Look {
    let l = this.looks.get(r.uid);
    if (!l) {
      // v1.5: the racer's skin; unknown / invalid ids → the default car (sanitizeSkinId)
      const view = new RemoteCarView(MP.MP_SLOT_COLORS[r.slot % MP.MP_SLOT_COLORS.length], sanitizeSkinId(r.skinId));
      this.scene.add(view.root);
      l = { view, fallT: 0, goalT: 0, waitK: 0 };
      this.looks.set(r.uid, l);
    }
    return l;
  }

  update(remotes: readonly RemoteDraw[], realDt: number): void {
    const g = this.game;
    const track = g.track;
    const jumps = g.sim.jumps;
    const camera = g.renderer.camera;
    for (const r of remotes) {
      const l = this.look(r);
      const p = r.pose;
      const hide = () => {
        l.view.visible = false;
        this.tags.hide(r.uid);
      };
      if (!r.connected || !p.visible) {
        hide();
        continue;
      }
      let opacity = MP.MP_OPACITY;
      // course-out: sink, then gone (SPEC 16.7)
      let sink = 0;
      if (p.outcome === 'courseOut') {
        l.fallT += realDt;
        if (l.fallT >= MP.MP_FALL_TIME) {
          hide();
          continue;
        }
        const k = l.fallT / MP.MP_FALL_TIME;
        sink = MP.MP_FALL_DEPTH * k * k;
      } else l.fallT = 0;
      // goal: the frames stop MP_SEND_AFTER_END after it; then fade out
      if (p.outcome === 'goal' && p.sinceRecv > MP.MP_GOAL_HIDE) {
        l.goalT += realDt;
        if (l.goalT >= MP.MP_GOAL_FADE) {
          hide();
          continue;
        }
        opacity *= 1 - l.goalT / MP.MP_GOAL_FADE;
      } else l.goalT = 0;
      const s = track.wrapS(p.sU);
      track.sampleAt(s, tp);
      track.toWorld(s, p.d, wp);
      // v1.6: hidden while the intro looks at the shared grid, or right at the cockpit camera
      if (g.hideRemoteNear(wp.x, wp.z)) {
        hide();
        continue;
      }
      const y = wp.y + jumps.surface(s) + p.h - sink;
      const pitch = -Math.atan(tp.grade + (p.airborne ? 0 : jumps.rampSlope(s)));
      l.view.setPose(wp.x, y, wp.z, p.yaw, pitch, tp.bank);
      // see-through, fainter near the own car (no contact at all)
      const near = Math.hypot(wp.x - g.car.x, wp.z - g.car.z) < MP.MP_FADE_NEAR;
      if (near) opacity = Math.min(opacity, MP.MP_NEAR_OPACITY);
      l.waitK = clamp01(l.waitK + (p.waiting ? realDt : -realDt) / MP.MP_WAIT_FADE);
      opacity *= 1 - 0.5 * l.waitK;
      l.view.setOpacity(opacity);
      l.view.setEffects({ brake: p.brake, boost: p.boost, drifting: p.drifting, mtLevel: p.mtLevel, crashed: p.outcome === 'crash' }, realDt);
      l.view.visible = true;
      this.tags.show(r.uid, wp.x, y, wp.z, camera, {
        rank: r.rank,
        name: r.name,
        color: MP.MP_SLOT_COLORS[r.slot % MP.MP_SLOT_COLORS.length],
        waiting: p.waiting,
      });
    }
  }

  dispose(): void {
    for (const l of this.looks.values()) l.view.dispose();
    this.looks.clear();
    this.tags.dispose();
  }
}
