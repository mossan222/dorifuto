// SNS share (result screen): site URL, hashtags, post length limits and the share image layout.
// The site URL is also written in index.html (og:url / og:image); change both together.

export const SHARE = {
  /** Public URL of the game (the link in every post). */
  SITE_URL: 'https://dorifuto.vercel.app/',
  /** Shown in the corner of the share image. */
  SITE_LABEL: 'dorifuto.vercel.app',
  /** Without '#'. */
  HASHTAGS: ['HighwayDriftAttack'] as const,
  X_INTENT: 'https://twitter.com/intent/tweet',
  LINE_SHARE: 'https://social-plugins.line.me/lineit/share',
  /** X: weighted length limit (CJK / emoji = 2, others = 1) and the fixed weight of a URL. */
  X_MAX_WEIGHT: 280,
  X_URL_WEIGHT: 23,
  /** Name in the image when none is registered. */
  DEFAULT_PLAYER: 'プレイヤー',
  FILE_NAME: 'drift-attack-result.png',
  /** Text shown after the image was saved (PC: attach it to the post). */
  SAVED_NOTE: '画像を保存しました。投稿に添付してください',
  SAVED_NOTE_ALONE: '画像を保存しました',
  SAVED_NOTE_MS: 6000,

  /** Share image (px). */
  IMAGE: {
    W: 1200,
    H: 630,
    /** Dark veil over the 3D frame (alpha) and the result panel (same colour as `.result`). */
    VEIL: 0.35,
    PANEL: { X: 150, Y: 128, W: 900, H: 400, R: 22, FILL: 'rgba(16, 22, 34, 0.86)' },
    LOGO: { X: 64, Y: 40, SMALL: 24, BIG: 40 },
    /** Top right: date and player name. */
    META: { RIGHT: 1136, Y: 54, SIZE: 22, MAX_W: 420 },
    COURSE: { Y: 180, SIZE: 28, MAX_W: 640 },
    BADGE: { SIZE: 17, PAD_X: 10, H: 28, GAP: 14 },
    TIME: { Y: 330, SIZE: 150, MAX_W: 800 },
    LINE: { Y: 405, SIZE: 38, GAP: 26, MAX_W: 820 },
    DIVIDER_Y: 440,
    STATS: { Y: 488, SIZE: 26, GAP: 46, MAX_W: 820 },
    URL: { RIGHT: 1136, Y: 590, SIZE: 22 },
    /** Smallest scale fitText() may shrink a line to. */
    MIN_FIT: 0.5,
  },
} as const;
