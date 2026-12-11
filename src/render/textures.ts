// Procedural canvas textures (no external assets). All results are cached.
import * as THREE from 'three';
import { PALETTE } from '../config/palette';

const cache = new Map<string, THREE.Texture>();

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function finish(key: string, c: HTMLCanvasElement, repeat = true, srgb = true): THREE.Texture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  cache.set(key, t);
  return t;
}

/** Sidewalk tiles. One texture repeat = 2 m × 2 m (2×2 tiles of 1 m). */
export function sidewalkTexture(): THREE.Texture {
  const key = 'sidewalk';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(128, 128);
  const tiles = [PALETTE.sidewalk, PALETTE.sidewalkAlt, PALETTE.sidewalkAlt, PALETTE.sidewalk];
  for (let i = 0; i < 4; i++) {
    g.fillStyle = tiles[i];
    g.fillRect((i % 2) * 64, Math.floor(i / 2) * 64, 64, 64);
  }
  g.strokeStyle = 'rgba(120,108,92,0.55)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(64, 0);
  g.lineTo(64, 128);
  g.moveTo(0, 64);
  g.lineTo(128, 64);
  g.rect(1, 1, 126, 126);
  g.stroke();
  return finish(key, c);
}

/** Subtle asphalt grain. One repeat = 8 m. */
export function asphaltTexture(): THREE.Texture {
  const key = 'asphalt';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(256, 256);
  g.fillStyle = PALETTE.asphalt;
  g.fillRect(0, 0, 256, 256);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2600; i++) {
    const v = rnd();
    g.fillStyle = v > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
    g.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  return finish(key, c);
}

/** One facade bay (3 m wide × 3.2 m floor) of a building with the given wall colour. */
export function facadeTexture(wall: string): THREE.Texture {
  const key = `facade:${wall}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(64, 64);
  g.fillStyle = wall;
  g.fillRect(0, 0, 64, 64);
  // window (keep the bottom-left corner pure wall: roofs sample it)
  const grad = g.createLinearGradient(0, 14, 0, 46);
  grad.addColorStop(0, PALETTE.windowGlint);
  grad.addColorStop(0.35, PALETTE.window);
  grad.addColorStop(1, PALETTE.window);
  g.fillStyle = grad;
  g.fillRect(12, 14, 40, 30);
  g.fillStyle = 'rgba(255,255,255,0.35)';
  g.fillRect(12, 44, 40, 3); // sill
  g.fillStyle = 'rgba(0,0,0,0.08)';
  g.fillRect(31, 14, 2, 30); // mullion
  return finish(key, c);
}

/** Soft elliptical drop shadow (black with radial alpha). */
export function blobShadowTexture(): THREE.Texture {
  const key = 'blob';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(128, 128);
  const grad = g.createRadialGradient(64, 64, 8, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.85)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.45)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return finish(key, c, false);
}

/** Start / goal checker band: 8 × 2 squares across one repeat (u = lateral, v = along). */
export function checkerTexture(): THREE.Texture {
  const key = 'checker';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(256, 64);
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 2; j++) {
      g.fillStyle = (i + j) % 2 ? PALETTE.checkerDark : PALETTE.checkerLight;
      g.fillRect(i * 32, j * 32, 32, 32);
    }
  }
  const t = finish(key, c);
  t.magFilter = THREE.NearestFilter;
  return t;
}

/** Overhead highway sign panel (green, white border and text). */
export function signPanelTexture(text: string): THREE.Texture {
  const key = `sign:${text}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(512, 128);
  g.fillStyle = PALETTE.signPanel;
  g.fillRect(0, 0, 512, 128);
  g.strokeStyle = PALETTE.signText;
  g.lineWidth = 6;
  g.strokeRect(8, 8, 496, 112);
  g.fillStyle = PALETTE.signText;
  g.font = 'bold 72px "Segoe UI", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 68);
  return finish(key, c, false);
}

/** Soft white radial glow (additive sprites: sparks). */
export function glowTexture(): THREE.Texture {
  const key = 'glow';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(64, 64);
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.8)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return finish(key, c, false);
}
