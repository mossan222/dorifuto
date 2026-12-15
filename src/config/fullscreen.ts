// Fullscreen toggle (Fullscreen API, PC / Android; iOS Safari → home-screen hint). Used by core/Fullscreen.ts
// and ui/FullscreenUi.ts.
export const FULLSCREEN = {
  KEY: 'KeyF', // toggle key (ignored while typing in a text field)
  TOAST_MS: 3200, // hint toast on screen
  /** Renderer re-measures after a change: at once, then again (Android reports the final size late). */
  RESIZE_AFTER_MS: [0, 150, 450],
  LABEL_ENTER: '⛶ フルスクリーン',
  LABEL_EXIT: '⛶ 全画面を解除',
  /** Compact pill on the course select. */
  SHORT_ENTER: '⛶ 全画面',
  SHORT_EXIT: '⛶ 解除',
  MSG_IOS: 'ホーム画面に追加すると、フルスクリーンで遊べます',
  MSG_UNSUPPORTED: 'このブラウザはフルスクリーン表示に対応していません',
  MSG_FAILED: 'フルスクリーンに切り替えられませんでした',
};
