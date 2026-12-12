// PWA (SPEC 14): update checks, update toast, install guide.
export const PWA = {
  /** Min interval between registration.update() calls on entering TITLE / COURSE_SELECT (SPEC 14.6). */
  UPDATE_CHECK_INTERVAL_MS: 30 * 60 * 1000,
  /** The update toast shrinks to a small badge after this (SPEC 14.6). */
  TOAST_COLLAPSE_MS: 10_000,
  /** Cache-name prefix of the precache (SPEC 14.5; must match tools/vite-plugin-sw.ts). */
  CACHE_PREFIX: 'hda-precache-',
  /** localStorage: the iOS install guide was auto-shown once (SPEC 14.7). */
  GUIDE_SHOWN_KEY: 'hda.v1.pwa.guideShown',
  /** localStorage: TITLE screens shown so far (the guide auto-shows from the N-th on). */
  TITLE_VIEWS_KEY: 'hda.v1.pwa.titleViews',
  /** Auto-show the iOS guide from this TITLE view on (SPEC 14.7: "2 回目以降"). */
  GUIDE_AUTO_FROM_VIEW: 2,
} as const;
