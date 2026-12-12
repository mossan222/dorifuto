import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { PWA } from './src/config/pwa.ts';
import { formatVersion } from './src/pwa/version.ts';
import { serviceWorkerPlugin } from './tools/vite-plugin-sw.ts';

/** YYYYMMDDHHmm (UTC) — BUILD_ID fallback when neither Vercel nor git gives a commit. */
function buildStamp(d: Date): string {
  return d.toISOString().replace(/[-:T]/g, '').slice(0, 12);
}

/** SPEC 14.8 / 14.10: Vercel's commit SHA → `git rev-parse --short HEAD` → build time. */
function buildId(now: Date): string {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA;
  if (sha) return sha.slice(0, 7);
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || buildStamp(now);
  } catch {
    return buildStamp(now);
  }
}

export default defineConfig(({ command }) => {
  const isBuild = command === 'build';
  const now = new Date();
  const id = isBuild ? buildId(now) : 'dev';
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
  return {
    base: './',
    server: { open: false, port: 5173 },
    // three.js alone is ~560 kB minified (~145 kB gzip); budget is 400 kB gzip (SPEC 8.3)
    build: { target: 'es2022', chunkSizeWarningLimit: 800 },
    // SPEC 14.8: build values only (dev keeps 'dev' through the fallbacks in src/pwa/version.ts)
    define: isBuild
      ? {
          __APP_VERSION__: JSON.stringify(pkg.version),
          __BUILD_ID__: JSON.stringify(id),
          __BUILD_TIME__: JSON.stringify(now.toISOString()),
        }
      : {},
    plugins: [serviceWorkerPlugin({ buildId: id, cachePrefix: PWA.CACHE_PREFIX, version: formatVersion(pkg.version, id) })],
  };
});
