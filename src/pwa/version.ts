// App version shown in the UI and used by the SW cache name / online records (SPEC 14.8).
// The values are injected by vite.config.ts `define` in production builds only; dev and Vitest fall back to 'dev'.
declare const __APP_VERSION__: string | undefined;
declare const __BUILD_ID__: string | undefined;
declare const __BUILD_TIME__: string | undefined;

/** `v0.2.0 (a1b2c3d)`, or `dev` when the build values are missing. */
export function formatVersion(version: string | undefined, buildId: string | undefined): string {
  if (!version || version === 'dev') return 'dev';
  return buildId && buildId !== 'dev' ? `v${version} (${buildId})` : `v${version}`;
}

export const APP_VERSION: string = typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : 'dev';
export const BUILD_ID: string = typeof __BUILD_ID__ !== 'undefined' && __BUILD_ID__ ? __BUILD_ID__ : 'dev';
export const BUILD_TIME: string = typeof __BUILD_TIME__ !== 'undefined' && __BUILD_TIME__ ? __BUILD_TIME__ : 'dev';
export const VERSION_LABEL: string = formatVersion(APP_VERSION, BUILD_ID);
