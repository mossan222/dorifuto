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

/** Curve arrow board: yellow with two black chevrons pointing to +u (right). */
export function curveSignTexture(): THREE.Texture {
  const key = 'curveSign';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(128, 128);
  g.fillStyle = PALETTE.curveSign;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = PALETTE.curveSignArrow;
  for (const x0 of [18, 62]) {
    g.beginPath();
    g.moveTo(x0, 14);
    g.lineTo(x0 + 22, 14);
    g.lineTo(x0 + 50, 64);
    g.lineTo(x0 + 22, 114);
    g.lineTo(x0, 114);
    g.lineTo(x0 + 28, 64);
    g.closePath();
    g.fill();
  }
  g.strokeStyle = PALETTE.curveSignArrow;
  g.lineWidth = 6;
  g.strokeRect(3, 3, 122, 122);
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

/**
 * Far skyline tower facade: one bay × one floor (SILHOUETTE.BAY × FLOOR). Glass with a light
 * spandrel band; the bottom-left corner is plain band colour (roofs sample it). White-ish so the
 * per-instance tint shows through.
 */
export function towerTexture(): THREE.Texture {
  const key = 'tower';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(32, 32);
  g.fillStyle = PALETTE.towerBand;
  g.fillRect(0, 0, 32, 32);
  const grad = g.createLinearGradient(0, 0, 0, 24);
  grad.addColorStop(0, PALETTE.windowGlint);
  grad.addColorStop(0.5, PALETTE.towerGlass);
  grad.addColorStop(1, PALETTE.towerGlass);
  g.fillStyle = grad;
  g.fillRect(3, 0, 29, 24);
  return finish(key, c);
}

/**
 * Ground plane city blocks: 3 × 3 blocks of `blockPx` px (streets, sidewalks, and plazas /
 * parking lots / parks). Deterministic.
 */
export function cityBlockTexture(blockM: number, streetM: number, sidewalkM: number): THREE.Texture {
  const key = `blocks:${blockM}:${streetM}:${sidewalkM}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const N = 3;
  const size = 1024;
  const pxm = size / (N * blockM);
  const [c, g] = canvas(size, size);
  g.fillStyle = PALETTE.groundStreet;
  g.fillRect(0, 0, size, size);
  let seed = 23;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const kinds = ['plaza', 'parking', 'park', 'plaza', 'parking', 'plaza', 'park', 'plaza', 'parking'];
  const st = (streetM / 2) * pxm;
  const sw = sidewalkM * pxm;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const x0 = i * blockM * pxm + st;
      const y0 = j * blockM * pxm + st;
      const w = blockM * pxm - 2 * st;
      g.fillStyle = PALETTE.groundSidewalk;
      g.fillRect(x0, y0, w, w);
      const ix = x0 + sw;
      const iy = y0 + sw;
      const iw = w - 2 * sw;
      const kind = kinds[i * N + j];
      if (kind === 'park') {
        g.fillStyle = PALETTE.groundPark;
        g.fillRect(ix, iy, iw, iw);
        g.fillStyle = PALETTE.groundParkDark;
        for (let k = 0; k < 40; k++) {
          g.beginPath();
          g.arc(ix + rnd() * iw, iy + rnd() * iw, (1.5 + rnd() * 2) * pxm, 0, Math.PI * 2);
          g.fill();
        }
      } else if (kind === 'parking') {
        g.fillStyle = PALETTE.groundParking;
        g.fillRect(ix, iy, iw, iw);
        g.strokeStyle = 'rgba(255,255,255,0.55)';
        g.lineWidth = Math.max(1, 0.15 * pxm);
        const stall = 2.6 * pxm;
        for (let row = 0; row < 3; row++) {
          const ry = iy + (row + 0.5) * (iw / 3);
          g.beginPath();
          for (let x = ix + stall; x < ix + iw - stall; x += stall) {
            g.moveTo(x, ry - 2.5 * pxm);
            g.lineTo(x, ry + 2.5 * pxm);
          }
          g.stroke();
        }
      } else {
        g.fillStyle = PALETTE.ground;
        g.fillRect(ix, iy, iw, iw);
      }
    }
  }
  // dashed centre lines
  g.strokeStyle = 'rgba(255,255,255,0.45)';
  g.lineWidth = Math.max(1, 0.15 * pxm);
  g.setLineDash([3 * pxm, 6 * pxm]);
  g.beginPath();
  for (let i = 0; i < N; i++) {
    const v = i * blockM * pxm;
    g.moveTo(v, 0);
    g.lineTo(v, size);
    g.moveTo(0, v);
    g.lineTo(size, v);
  }
  g.stroke();
  return finish(key, c);
}

/**
 * Boost pad chevrons (SPEC 5.1): white "^" arrows on transparent, pointing to +v (the driving
 * direction). Tinted by the material colour; repeats along v.
 */
export function chevronTexture(): THREE.Texture {
  const key = 'chevron';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(128, 128);
  g.clearRect(0, 0, 128, 128);
  // canvas y grows downwards, texture v upwards: the tip sits at the top (high v)
  g.fillStyle = 'rgba(255,255,255,1)';
  g.beginPath();
  g.moveTo(64, 14);
  g.lineTo(122, 78);
  g.lineTo(122, 112);
  g.lineTo(64, 48);
  g.lineTo(6, 112);
  g.lineTo(6, 78);
  g.closePath();
  g.fill();
  return finish(key, c, true, true);
}

/** Jump ramp surface (SPEC 11.2): yellow with black chevrons pointing to +v (the driving direction). */
export function jumpRampTexture(): THREE.Texture {
  const key = 'jumpRamp';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#f2c200';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#141414';
  g.beginPath();
  g.moveTo(64, 10);
  g.lineTo(124, 70);
  g.lineTo(124, 106);
  g.lineTo(64, 46);
  g.lineTo(4, 106);
  g.lineTo(4, 70);
  g.closePath();
  g.fill();
  return finish(key, c);
}

/** `JUMP` road paint (white on transparent), read from the approaching car (top = ahead). */
export function jumpPaintTexture(): THREE.Texture {
  const key = 'jumpPaint';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(256, 512);
  g.clearRect(0, 0, 256, 512);
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.font = 'bold 150px "Segoe UI", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // tall letters: painted road text is stretched along the travel direction
  g.save();
  g.translate(128, 256);
  g.scale(1, 2.6);
  g.fillText('JUMP', 0, 0);
  g.restore();
  return finish(key, c, false);
}

/** Overhead jump sign: `JUMP ▲` (yellow) or, for a jump without parapets, red `NO FENCE`. */
export function jumpSignTexture(noFence: boolean): THREE.Texture {
  const key = `jumpSign:${noFence}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(512, 128);
  g.fillStyle = noFence ? '#c8141c' : '#f2c200';
  g.fillRect(0, 0, 512, 128);
  g.strokeStyle = noFence ? '#ffffff' : '#141414';
  g.lineWidth = 6;
  g.strokeRect(8, 8, 496, 112);
  g.fillStyle = noFence ? '#ffffff' : '#141414';
  g.font = 'bold 64px "Segoe UI", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(noFence ? '▲ NO FENCE' : 'JUMP ▲', 256, 68);
  return finish(key, c, false);
}

/** Hazard shoulder zebra (SPEC 11.3): red / white diagonal stripes, u across, v along the track. */
export function hazardZebraTexture(): THREE.Texture {
  const key = 'hazardZebra';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#f4f4f4';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#d81e1e';
  for (let k = -2; k < 4; k++) {
    g.beginPath();
    g.moveTo(k * 64, 0);
    g.lineTo(k * 64 + 32, 0);
    g.lineTo(k * 64 + 32 + 128, 128);
    g.lineTo(k * 64 + 128, 128);
    g.closePath();
    g.fill();
  }
  return finish(key, c);
}

/** Caution stripes (SPEC 11.2, step-down face): yellow / black diagonals, repeating in u and v. */
export function cautionStripeTexture(): THREE.Texture {
  const key = 'cautionStripe';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#f2c200';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#141414';
  for (let k = -2; k < 4; k++) {
    g.beginPath();
    g.moveTo(k * 64, 0);
    g.lineTo(k * 64 + 32, 0);
    g.lineTo(k * 64 + 32 + 128, 128);
    g.lineTo(k * 64 + 128, 128);
    g.closePath();
    g.fill();
  }
  return finish(key, c);
}

/** Delineator pole (SPEC 11.3): red / white bands along v. */
export function hazardPoleTexture(): THREE.Texture {
  const key = 'hazardPole';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(16, 64);
  for (let k = 0; k < 4; k++) {
    g.fillStyle = k % 2 === 0 ? '#e01a1a' : '#ffffff';
    g.fillRect(0, k * 16, 16, 16);
  }
  return finish(key, c, false);
}

/** Rows of the hazard sign atlas (top → bottom, v from 1 down). */
export const HAZARD_SIGN_ROWS = { warn: 0, dangerRight: 1, dangerLeft: 2, post: 3 } as const;

/**
 * Hazard sign atlas (SPEC 11.3), 4 rows: `⚠ ガードレールなし`, `DANGER ▶`, `◀ DANGER` (amber boards) and a
 * plain grey row for posts / parapet end caps.
 */
export function hazardSignTexture(): THREE.Texture {
  const key = 'hazardSign';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(512, 512);
  const texts = ['⚠ ガードレールなし', 'DANGER ▶', '◀ DANGER'];
  for (let i = 0; i < 3; i++) {
    const y = i * 128;
    g.fillStyle = '#ffb000';
    g.fillRect(0, y, 512, 128);
    g.strokeStyle = '#141414';
    g.lineWidth = 8;
    g.strokeRect(8, y + 8, 496, 112);
    g.fillStyle = '#141414';
    g.font = i === 0 ? 'bold 58px "Segoe UI", "Yu Gothic", Meiryo, sans-serif' : 'bold 76px "Segoe UI", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(texts[i], 256, y + 68, 480);
  }
  g.fillStyle = '#8a8d93';
  g.fillRect(0, 384, 512, 128);
  return finish(key, c, false);
}

/** Overhead hairpin sign (SPEC 11.5): `HAIRPIN` + the advisory speed, yellow on dark green. */
export function hairpinSignTexture(kmh: number): THREE.Texture {
  const key = `hairpinSign:${kmh}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(512, 128);
  g.fillStyle = '#0d5a3a';
  g.fillRect(0, 0, 512, 128);
  g.strokeStyle = '#ffffff';
  g.lineWidth = 6;
  g.strokeRect(8, 8, 496, 112);
  g.fillStyle = '#ffd400';
  g.font = 'bold 60px "Segoe UI", Arial, sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText('HAIRPIN', 30, 68);
  // advisory speed in a white-ringed box
  g.fillStyle = '#ffffff';
  g.fillRect(300, 22, 190, 88);
  g.fillStyle = '#141414';
  g.textAlign = 'center';
  g.font = 'bold 52px "Segoe UI", Arial, sans-serif';
  g.fillText(String(kmh), 372, 62);
  g.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  g.fillText('km/h', 456, 86);
  return finish(key, c, false);
}

/** Braking boards atlas (SPEC 11.5): rows `150`, `100`, `50` (black on white) and a grey post row. */
export function brakingBoardTexture(): THREE.Texture {
  const key = 'brakingBoard';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(128, 512);
  ['150', '100', '50'].forEach((t, i) => {
    const y = i * 128;
    g.fillStyle = '#ffffff';
    g.fillRect(0, y, 128, 128);
    g.strokeStyle = '#141414';
    g.lineWidth = 6;
    g.strokeRect(5, y + 5, 118, 118);
    g.fillStyle = '#141414';
    g.font = 'bold 60px "Segoe UI", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(t, 64, y + 68, 112);
  });
  g.fillStyle = '#8a8d93';
  g.fillRect(0, 384, 128, 128);
  return finish(key, c, false);
}

/** Hairpin inner curb (SPEC 11.5): red / white blocks along v. */
export function curbTexture(): THREE.Texture {
  const key = 'curb';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(16, 64);
  g.fillStyle = '#d81e1e';
  g.fillRect(0, 0, 16, 32);
  g.fillStyle = '#f4f4f4';
  g.fillRect(0, 32, 16, 32);
  return finish(key, c);
}

/**
 * v1.3 gap signs atlas (SPEC 13.7 / 13.5): top half the amber advance sign `GAP 50m ／ MIN 155 km/h`, bottom
 * half the traffic closure `本線通行止め / EXIT ONLY` (v 0.5–1 / 0–0.5).
 */
export function gapSignTexture(gapM: number, kmh: number): THREE.Texture {
  const key = `gapSign:${gapM}:${kmh}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(512, 256);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // advance sign (amber)
  g.fillStyle = '#ffb000';
  g.fillRect(0, 0, 512, 128);
  g.strokeStyle = '#141414';
  g.lineWidth = 6;
  g.strokeRect(8, 8, 496, 112);
  g.fillStyle = '#141414';
  g.font = 'bold 50px "Segoe UI", Arial, sans-serif';
  g.fillText(`GAP ${Math.round(gapM)}m`, 256, 44);
  g.font = 'bold 36px "Segoe UI", Arial, sans-serif';
  g.fillText(`MIN ${kmh} km/h`, 256, 94);
  // closure (red)
  g.fillStyle = '#c8141c';
  g.fillRect(0, 128, 512, 128);
  g.strokeStyle = '#ffffff';
  g.strokeRect(8, 136, 496, 112);
  g.fillStyle = '#ffffff';
  g.font = 'bold 46px "Segoe UI", "Yu Gothic", "Meiryo", sans-serif';
  g.fillText('本線通行止め', 256, 172);
  g.font = 'bold 34px "Segoe UI", Arial, sans-serif';
  g.fillText('◀ EXIT ONLY', 256, 222);
  return finish(key, c, false);
}

/** v1.3 gap road paint atlas: `GAP` (v 0.5–1) and `LANDING ▲` (v 0–0.5), stretched along the track. */
export function gapPaintTexture(): THREE.Texture {
  const key = 'gapPaint';
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(256, 1024);
  g.clearRect(0, 0, 256, 1024);
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const word = (text: string, cy: number, px: number) => {
    g.save();
    g.translate(128, cy);
    g.scale(1, 2.6);
    g.font = `bold ${px}px "Segoe UI", Arial, sans-serif`;
    g.fillText(text, 0, 0);
    g.restore();
  };
  word('GAP', 256, 150);
  g.fillStyle = 'rgba(120,255,150,0.92)';
  word('▲', 690, 120);
  word('LANDING', 880, 56);
  return finish(key, c, false);
}

/**
 * v1.3 landing guide lights (SPEC 13.7): `rows` rows of one LED cell each (u: one LED per repeat); row 0 is
 * the brightest, the next ones fade (a chasing head when the v offset steps). A fresh texture per call (its
 * offset is animated per course).
 */
export function landingLightTexture(rows: number): THREE.Texture {
  const [c, g] = canvas(64, 64 * rows);
  g.clearRect(0, 0, 64, 64 * rows);
  for (let k = 0; k < rows; k++) {
    const a = [1, 0.5, 0.28, 0.16, 0.12, 0.12][Math.min(k, 5)];
    const cy = 64 * rows - (k * 64 + 32); // row 0 at the bottom (v = 0)
    g.save();
    g.translate(32, cy);
    g.scale(1, 0.3); // a cell is stretched ×3 along the track
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, 26);
    grad.addColorStop(0, `rgba(255,255,255,${a})`);
    grad.addColorStop(0.45, `rgba(255,255,255,${a * 0.85})`);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, 26, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/**
 * v1.7 windshield drops (render/fx/Windshield.ts, SPEC_WEATHER_AND_REAR_VIEW 3.3 R-4): data texture, made once.
 * R = drop shape with a highlight, G = appear phase 0..1 (per drop), B = drop size; tiles seamlessly.
 */
export function raindropTexture(size: number, drops: number, seed = 0x7a1d): THREE.Texture {
  const key = `raindrop.${size}.${drops}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(size, size);
  const img = g.createImageData(size, size);
  const px = img.data;
  for (let i = 3; i < px.length; i += 4) px[i] = 255;
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let k = 0; k < drops; k++) {
    const cx = rnd() * size;
    const cy = rnd() * size;
    const r = size * (0.008 + 0.022 * rnd() * rnd());
    const phase = rnd();
    const ry = r * (1 + 0.35 * rnd()); // a little elongated
    const R = Math.ceil(ry) + 1;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const u = dx / r;
        const v = dy / ry;
        const d2 = u * u + v * v;
        if (d2 > 1) continue;
        // body darker, a highlight up-left, bright rim at the bottom
        const hl = Math.max(0, 1 - ((u + 0.35) ** 2 + (v + 0.35) ** 2) * 6);
        const val = Math.min(1, 0.35 + 0.25 * d2 + 0.8 * hl);
        const x = (((Math.round(cx) + dx) % size) + size) % size;
        const y = (((Math.round(cy) + dy) % size) + size) % size;
        const o = (y * size + x) * 4;
        const R8 = Math.round(val * 255);
        if (R8 > px[o]) {
          px[o] = R8;
          px[o + 1] = Math.round(phase * 255);
          px[o + 2] = Math.round(Math.min(1, r / (size * 0.03)) * 255);
        }
      }
    }
  }
  g.putImageData(img, 0, 0);
  const t = finish(key, c, true, false);
  t.anisotropy = 1;
  return t;
}
