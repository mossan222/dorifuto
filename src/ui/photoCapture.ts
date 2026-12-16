// Photo capture / save / share (docs/SPEC_REPLAY_AND_PHOTO.md 3.4). The frame is rendered and copied in the
// same task (Renderer.snapshot: no preserveDrawingBuffer), without the overlays (speed lines, mirror,
// crossfade) and the mirror pre-pass; DOM UI never reaches the canvas. The watermark is drawn on the copy.
import { PHOTO } from '../config/photo';
import { drawWatermark } from './watermark';

export interface Snapshotter {
  snapshot(opts: { overlays?: boolean; prePass?: boolean }): HTMLCanvasElement | null;
}

/** `HDA_<courseId>_<yyyymmdd-hhmmss>.png` */
export function photoFileName(courseId: string, d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${PHOTO.FILE_PREFIX}${courseId}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
}

/** The clean frame + watermark (info null: logo only, false: none). Null when the canvas cannot be read. */
export function capturePhoto(r: Snapshotter, watermark: string | null | false): HTMLCanvasElement | null {
  const c = r.snapshot({ overlays: false, prePass: false });
  if (!c) return null;
  if (watermark !== false) {
    const ctx = c.getContext('2d');
    if (ctx) drawWatermark(ctx, c.width, c.height, watermark);
  }
  return c;
}

export function canvasToBlob(c: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((res) => {
    try {
      c.toBlob((b) => res(b), 'image/png');
    } catch {
      res(null);
    }
  });
}

/** The device share sheet takes this file. */
export function canShareFile(file: File | null): file is File {
  try {
    return file !== null && typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true;
  } catch {
    return false;
  }
}

/** Download through an <a download> (PC). */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
