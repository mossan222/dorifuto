// npm run icons (SPEC 14.4): public/icons/icon.svg → the PNG set. The PNGs are committed; the build never runs this.
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const dir = new URL('../public/icons/', import.meta.url);
const master = await readFile(new URL('icon.svg', dir), 'utf8');
const BG = '#0b0d12';

/** The master nested at (x, y) with size s inside a 1024 canvas. */
const nested = (x, y, s) => master.replace('<svg ', `<svg x="${x}" y="${y}" `).replace(/width="1024" height="1024"/, `width="${s}" height="${s}"`);

// purpose "any": 6% transparent margin, rounded corners transparent (the OS shapes it further)
const pad = Math.round(1024 * 0.06);
const inner = 1024 - pad * 2;
const anySvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
<defs><clipPath id="r"><rect x="${pad}" y="${pad}" width="${inner}" height="${inner}" rx="${Math.round(inner * 0.2)}"/></clipPath></defs>
<g clip-path="url(#r)">${nested(pad, pad, inner)}</g></svg>`;

// favicon: the car silhouette only, cropped
const defs = master.match(/<defs>[\s\S]*?<\/defs>/)[0];
const car = master.match(/<!--car-->([\s\S]*?)<!--\/car-->/)[1];
const favSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="236 330 552 552" width="1024" height="1024">${defs}${car}</svg>`;

async function out(name, svg, size, flatten = false) {
  let img = sharp(Buffer.from(svg), { density: 144 }).resize(size, size);
  if (flatten) img = img.flatten({ background: BG });
  await writeFile(new URL(name, dir), await img.png({ compressionLevel: 9 }).toBuffer());
  console.log(`icons/${name} ${size}×${size}`);
}

await out('icon-192.png', anySvg, 192);
await out('icon-512.png', anySvg, 512);
await out('icon-maskable-512.png', master, 512, true); // full bleed; key elements inside the 80% circle
await out('apple-touch-icon.png', master, 180, true); // no transparency, no rounding (iOS rounds)
await out('favicon-32.png', favSvg, 32);
