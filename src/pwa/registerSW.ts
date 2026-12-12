// Service Worker registration (SPEC 14.5 / 14.6). Production builds only; never in `npm run dev` / Vitest.
// ?sw=0 unregisters the SW and drops the precache (escape hatch when something is stuck).
import { PWA } from '../config/pwa';

export interface SwHooks {
  /** A new SW is installed and waiting; `version` is its label (null if it did not answer). */
  onWaiting(version: string | null): void;
}

function askVersion(w: ServiceWorker): Promise<string | null> {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), 1500);
    ch.port1.onmessage = (e) => {
      clearTimeout(t);
      const d = e.data as { version?: string } | null;
      resolve(d?.version ?? null);
    };
    try {
      w.postMessage({ type: 'GET_VERSION' }, [ch.port2]);
    } catch {
      clearTimeout(t);
      resolve(null);
    }
  });
}

async function unregisterAll(): Promise<void> {
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith(PWA.CACHE_PREFIX)).map((k) => caches.delete(k)));
  } catch {
    /* ignore */
  }
}

export async function registerSW(hooks: SwHooks): Promise<ServiceWorkerRegistration | null> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return null;
  if (new URLSearchParams(location.search).get('sw') === '0') {
    await unregisterAll();
    return null;
  }
  let reg: ServiceWorkerRegistration;
  try {
    reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
  } catch {
    return null;
  }
  const notify = (w: ServiceWorker) => void askVersion(w).then((v) => hooks.onWaiting(v));
  const track = (w: ServiceWorker) =>
    w.addEventListener('statechange', () => {
      // with no controller this is the first install, not an update
      if (w.state === 'installed' && navigator.serviceWorker.controller) notify(w);
    });
  if (reg.waiting && navigator.serviceWorker.controller) notify(reg.waiting);
  if (reg.installing) track(reg.installing);
  reg.addEventListener('updatefound', () => {
    if (reg.installing) track(reg.installing);
  });
  checkForUpdate(reg);
  return reg;
}

export function checkForUpdate(reg: ServiceWorkerRegistration | null): void {
  reg?.update().catch(() => {});
}

/** Activate the waiting SW and reload once it controls the page (SPEC 14.6). */
export function applyUpdate(reg: ServiceWorkerRegistration | null): void {
  const w = reg?.waiting;
  if (!w) {
    location.reload();
    return;
  }
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return;
    reloaded = true;
    location.reload();
  });
  w.postMessage({ type: 'SKIP_WAITING' });
}
