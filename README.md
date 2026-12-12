# HIGHWAY DRIFT ATTACK（仮称）

高架ハイウェイを舞台にした、ドリフト＆ミニターボで駆け抜けるタイムアタックゲーム（Three.js + TypeScript + Vite）。
仕様は [docs/SPEC.md](docs/SPEC.md)、実装タスクは [docs/TASKS.md](docs/TASKS.md) を参照。

## 起動

```sh
npm install
npm run dev      # 開発サーバ（?debug=1 でデバッグ表示）
npm test         # Vitest
npm run build    # 型チェック＋ビルド
```

## PWA（アプリインストール、SPEC 14）

- `npm run build && npm run preview` で Service Worker 込みの動作を確認できる（`npm run dev` では SW を登録しない）。
- `?sw=0` で登録済み SW とキャッシュを解除（トラブル時の逃げ道）。
- アイコンは `public/icons/icon.svg` を編集して `npm run icons`（sharp で PNG を再生成し、生成物をコミット）。
- 版表示は package.json の `version` とコミット（`VERCEL_GIT_COMMIT_SHA` → `git rev-parse` → ビルド時刻）。公開ごとに version を上げる。

## 公開（Vercel、SPEC 14.10）

- GitHub 連携でプロジェクトを作成: Framework Preset `Vite`、Build Command `npm run build`、Output Directory `dist`。`main` への push で Production、その他は Preview。
- キャッシュヘッダは `vercel.json`（`sw.js`・`index.html`・`manifest.webmanifest` は `no-cache`、`assets/*` は immutable）。
- 環境変数（`.env.example` 参照）は Project Settings > Environment Variables に登録。**Preview 環境は `VITE_ONLINE=0`**（本番のランキング・ルームを汚さない）。変更後は再デプロイ。
