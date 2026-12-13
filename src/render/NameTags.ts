// Name tags over the remote cars (SPEC 16.7): a DOM overlay `2 KAZE` (current rank + name) in a frame of
// the slot colour, MP_TAG_HEIGHT over the car, smaller with distance up to MP_TAG_MAX_DIST, always on top
// (no occlusion test). ⏳ while the car waits for data. v1.4 (SPEC 15.11): also the solo online #1 ghost
// (`👑 1ST KAZE`, rank given as text).
import * as THREE from 'three';
import { MP } from '../config/mp';

const v = new THREE.Vector3();

export interface TagInfo {
  /** Current rank, or a label such as `👑 1ST`. */
  rank: number | string;
  name: string;
  color: string;
  waiting: boolean;
  /** Extra size factor (1 = room race tag) and opacity (1 = opaque); the online #1 ghost uses less. */
  scale?: number;
  opacity?: number;
  /** Extra class on the tag (e.g. `is-top`). */
  cls?: string;
}

/** 0 at `near` or closer, 1 at `far` or farther, linear between (the #1 ghost tag fades out up close). */
export function nearFade(dist: number, near: number, far: number): number {
  if (far <= near) return dist >= far ? 1 : 0;
  return Math.min(1, Math.max(0, (dist - near) / (far - near)));
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export class NameTags {
  private readonly root: HTMLDivElement;
  private readonly tags = new Map<string, { el: HTMLDivElement; html: string; color: string }>();

  constructor(ui: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'mp-tags';
    ui.appendChild(this.root);
  }

  private tag(id: string): { el: HTMLDivElement; html: string; color: string } {
    let t = this.tags.get(id);
    if (!t) {
      const el = document.createElement('div');
      el.className = 'mp-tag';
      this.root.appendChild(el);
      t = { el, html: '', color: '' };
      this.tags.set(id, t);
    }
    return t;
  }

  /** Place the tag of `id` over world point (x, y, z); hidden when behind the camera or too far. */
  show(id: string, x: number, y: number, z: number, camera: THREE.Camera, info: TagInfo): void {
    const t = this.tag(id);
    const dist = camera.position.distanceTo(v.set(x, y, z));
    v.y += MP.MP_TAG_HEIGHT;
    v.project(camera);
    if (dist > MP.MP_TAG_MAX_DIST || v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) {
      t.el.style.display = 'none';
      return;
    }
    const html = `<b>${typeof info.rank === 'number' ? info.rank : esc(info.rank)}</b> ${esc(info.name)}${info.waiting ? ' ⏳' : ''}`;
    if (html !== t.html) {
      t.html = html;
      t.el.innerHTML = html;
    }
    if (info.color !== t.color) {
      t.color = info.color;
      t.el.style.borderColor = info.color;
      t.el.style.setProperty('--slot', info.color);
    }
    const opacity = info.opacity ?? 1;
    if (opacity <= 0.01) {
      t.el.style.display = 'none';
      return;
    }
    if (info.cls && !t.el.classList.contains(info.cls)) t.el.classList.add(info.cls);
    const k = Math.min(1, dist / MP.MP_TAG_MAX_DIST);
    const scale = (1 - (1 - MP.MP_TAG_MIN_SCALE) * k) * (info.scale ?? 1);
    const sx = ((v.x + 1) / 2) * 100;
    const sy = ((1 - v.y) / 2) * 100;
    t.el.style.display = '';
    t.el.style.opacity = opacity < 1 ? opacity.toFixed(2) : '';
    t.el.style.left = `${sx}%`;
    t.el.style.top = `${sy}%`;
    t.el.style.transform = `translate(-50%, -100%) scale(${scale.toFixed(3)})`;
  }

  hide(id: string): void {
    const t = this.tags.get(id);
    if (t) t.el.style.display = 'none';
  }

  dispose(): void {
    this.root.remove();
    this.tags.clear();
  }
}
