// Vite plugin (build only, SPEC 14.5): after the bundle and public/ are written, list dist/ and write dist/sw.js.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from 'vite';
import { buildPrecacheList, renderServiceWorker, type PrecacheFile } from './precache.ts';

async function listFiles(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const ent of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...(await listFiles(full, base)));
    else if (ent.isFile()) out.push(path.relative(base, full));
  }
  return out;
}

export function serviceWorkerPlugin(opts: { buildId: string; cachePrefix: string; version: string }): Plugin {
  let outDir = 'dist';
  return {
    name: 'hda-service-worker',
    apply: 'build',
    configResolved(c) {
      outDir = path.resolve(c.root, c.build.outDir);
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      async handler() {
        const files: PrecacheFile[] = [];
        for (const rel of await listFiles(outDir)) files.push({ path: rel, data: new Uint8Array(await readFile(path.join(outDir, rel))) });
        const list = buildPrecacheList(files);
        await writeFile(path.join(outDir, 'sw.js'), renderServiceWorker(list, opts.buildId, opts.cachePrefix, opts.version));
        const bytes = files.filter((f) => f.path.replace(/\\/g, '/') in list).reduce((n, f) => n + f.data.length, 0);
        this.info?.(`sw.js: ${Object.keys(list).length} files, ${(bytes / 1048576).toFixed(1)} MB precached`);
      },
    },
  };
}
