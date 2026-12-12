// Online configuration from the Vite env and the URL (SPEC 15.2). Pure.

export interface FirebaseEnv {
  apiKey: string;
  authDomain: string;
  databaseURL: string;
  projectId: string;
  appId: string;
  /** Reserved (App Check, not used in the first release, SPEC 15.8). */
  appCheckSiteKey?: string;
}

/** 'off' = NullBackend, 'mock' = MemoryBackend, 'firebase' = FirebaseBackend. */
export type OnlineMode = 'off' | 'mock' | 'firebase';

type Env = Record<string, string | boolean | undefined>;

const str = (v: string | boolean | undefined): string => (typeof v === 'string' ? v.trim() : '');

/** The Firebase web config, or null when any required VITE_FIREBASE_* is missing / empty. */
export function readFirebaseEnv(env: Env): FirebaseEnv | null {
  const cfg = {
    apiKey: str(env.VITE_FIREBASE_API_KEY),
    authDomain: str(env.VITE_FIREBASE_AUTH_DOMAIN),
    databaseURL: str(env.VITE_FIREBASE_DATABASE_URL),
    projectId: str(env.VITE_FIREBASE_PROJECT_ID),
    appId: str(env.VITE_FIREBASE_APP_ID),
  };
  if (Object.values(cfg).some((v) => v === '')) return null;
  const key = str(env.VITE_FIREBASE_APPCHECK_SITE_KEY);
  return key ? { ...cfg, appCheckSiteKey: key } : cfg;
}

/**
 * ?online=0 → off, ?online=mock → mock (no Firebase needed), VITE_ONLINE=0 → off (the whole build),
 * else firebase when the env is complete, else off.
 */
export function onlineMode(env: Env, params: URLSearchParams): OnlineMode {
  const p = params.get('online');
  if (p === '0') return 'off';
  if (p === 'mock') return 'mock';
  if (str(env.VITE_ONLINE) === '0') return 'off';
  return readFirebaseEnv(env) ? 'firebase' : 'off';
}
