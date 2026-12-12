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

## オンライン機能のセットアップ（Firebase ランキング、SPEC 15）

`.env.local` が無ければオンラインは無効（ソロはそのまま遊べる）。Firebase なしで UI を確かめるには `?online=mock`（タブ内のモックデータ）。`?online=0` で強制無効。

1. [Firebase コンソール](https://console.firebase.google.com/) でプロジェクトを作成（料金プラン **Spark**、Google アナリティクス不要）。
2. **Authentication** > Sign-in method で **匿名** を有効化。
3. **Realtime Database** を作成（ロケーション **`asia-southeast1`**、ロックモードで開始）。Hosting・Functions・App Check は使わない。
4. プロジェクトの設定 > マイアプリ で **Web アプリ** を追加し、表示された値を `.env.local` に書く（`.env.example` をコピー。`VITE_FIREBASE_DATABASE_URL` は Realtime Database 画面の URL）。Vercel にも同じ値を環境変数として登録（Preview は `VITE_ONLINE=0`）。
5. ルールとボード設定を投入（Firebase CLI: `npm i -g firebase-tools` → `firebase login` → `firebase use --add` でプロジェクトを選択）:
   ```sh
   firebase deploy --only database                               # database.rules.json
   npm run online-config                                         # コースデータ → online-config.json
   firebase database:set /v1/config/boards online-config.json    # またはコンソールで /v1/config/boards にインポート
   ```
   **コースの version を上げるときは、公開前に `npm run online-config` → `database:set` で新しいボードを先に投入する**（未登録のボードへの書き込みはルールで拒否される）。
6. `npm run dev` → タイトル表示 3 秒後に接続。ゴール → リザルトの ONLINE 行 → `L` でランキング。

**不正な記録の削除**: Firebase コンソール > Realtime Database > データ で `/v1/lb/<board>/<mode>/<uid>` を選んで削除する（ルールはクライアントからの削除を拒否するので、コンソールからのみ）。同じ uid の名前は `/v1/players/<uid>` で確認できる。

確認用: `?debug=1` か `?online=mock` のとき、コンソールの `__online`（`online` / `store` / `ranking`、mock では `backend`）から状態を見たり、手動で書き込んでルール拒否を試したりできる（例: `await __online.online.run(b => b.set('/v1/lb/bayside_v2/survival/' + __online.online.uid, { name: 'x', timeMs: 999999, at: { '.sv': 'timestamp' }, appVersion: 'dev' }))` → `denied`）。
