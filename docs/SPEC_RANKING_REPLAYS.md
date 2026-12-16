# SPEC: ランキングからの個別リプレイ再生（全プレイヤーの走り観戦）

> 状態: **確定・実装済み（v1.9）**。7 章の決定事項は **Q1〜Q5 すべて A で確定**。
> 実装: `src/online/ranking/runReplays.ts`（保存・取得・キャッシュ・削除）、`src/ui/RankingPanel.ts` / `src/ui/rankingRows.ts`（▶ 列・スキンチップ）、`src/core/ReplayController.ts` / `src/core/ReplayReturn.ts`（戻り先）。テスト: `tests/runReplays.test.ts` / `tests/rankingReplayUi.test.ts`。
> 関連: docs/SPEC.md 15.5–15.8（ランキング・ルール）、15.11（1 位ゴースト）、docs/SPEC_REPLAY_AND_PHOTO.md 2（リプレイ）・3（フォトモード）。

---

## 0. 要約

| 項目 | 方針（推奨案） |
|---|---|
| 保存形式 | 既存 `HDAZ`（15 Hz 位置・差分圧縮、60 s ≈ 13 000 文字）をそのまま全員分に拡張。入力テープは将来用にルールだけ予約（Q1）。 |
| 保存先 | 新パス `/v1/runs/{board}/{mode}/{uid}`（プレイヤーごとに最新 PB 1 件を上書き）。`/v1/ghosts`（1 位）は**据え置き**（旧クライアント互換）。 |
| 一覧／本体の分離 | 一覧 `/v1/lb/...` には **リプレイ有無フラグ `rp`（数値 1 個）だけ**を追加。本体は ▶ を押したときだけ `/v1/runs/.../{uid}` を 1 件取得（ルール上も一括読み不可）。 |
| 肥大化防止 | アップロードは **自分の順位が上位 `RUNS.KEEP_TOP_N = 50` 以内のときだけ**。1 件 ≤ 32 000 文字。プレイヤーごとに 1 件の上書き（Q2）。 |
| 古い記録 | `rp` が無い（または `rp ≠ timeMs`）行は ▶ をグレーアウト（押しても何も起きない）。 |
| 再生 | 既存の位置再生（`origin: 'top'` と同じ pose モード）。カメラ切替・シーク・フォトモードそのまま。 |
| 戻り | リプレイ終了 → 下の状態に `resume` → **ランキングを同じコース・モード・スクロール位置で再表示**（Q4）。 |

---

## 1. 既存コード ＆ Firebase ルールの調査結果

### 1.1 `/v1/...` パス構成（`database.rules.json`）

| パス | 内容 | 読み | 書き |
|---|---|---|---|
| `/v1/config/boards/{board}` | `{ minMs, maxMs, enabled }`（`scripts/gen-online-config.mjs`） | 全員 | 不可（管理者のみ） |
| `/v1/players/{uid}` | `{ name, updatedAt }` | 全員 | 本人 |
| `/v1/lb/{board}/{mode}/{uid}` | `{ name, timeMs, splitsMs?, at, appVersion, input?, mp? }`、`$other: false` | **`{mode}` 単位で全員**（`.indexOn: timeMs`） | 本人。新規 or（**より速い** かつ前回から 15 s 以上）or（`timeMs`・`at` 不変＝名前だけの更新） |
| `/v1/ghosts/{board}/{mode}` | `{ uid, name, timeMs, at, data }`（**板×モードに 1 件**）、`$other: false` | 全員 | 認証済み・`uid` 本人・**`timeMs` が本人の lb 記録と一致**・既存より速い（または既存も本人）。`data` 16〜32 000 文字 |
| `/v1/rooms`, `/v1/lobbies` | ルーム対戦（本件と無関係） | — | — |

- `board` = `"<courseId>_v<courseVersion>"`（`online/ranking/boardKey.ts`）。`mode` = `timeattack | survival`。
- コースの `timeLimit` は現状すべて ≤ 120 s（bayside / moonridge / skyline 120、midtown 90）→ HDAZ は最大 ≈ 1 801 サンプル ≈ 19.8 KB ≈ **26 400 文字**で、上限 32 000 に収まる。

### 1.2 結論: 現在サーバに保存されているゴーストは **1 位の 1 件だけ**

- `/v1/ghosts/{board}/{mode}` は板×モードに 1 件。アップロード（`TopGhostService.offer`、`online/ranking/topGhost.ts`）は RESULT の ONLINE 行が `ranked` かつ **`rank === '1'`** のときだけ（`online/setup.ts` `resultShown`）。
- 1 位が抜かれると、新 1 位がアップロードした時点で旧 1 位のゴーストは**上書きで消える**。2 位以下の走行データはどこにも残っていない。
- lb エントリには走行データもその有無フラグも無く、`$other: false` のためフィールド追加はルール変更なしでは不可。
- ローカルには各自の PB ゴースト（`HDAG` 30 Hz、`SaveStore.getGhost`）と PB 入力テープ（`HDAR`、`SaveStore.getReplay`）がある。**未アップロードの過去 PB はローカルにだけ残っている可能性がある**（→ 3.5 のバックフィル）。

### 1.3 1 位ゴーストの保存・取得経路（既存）

```
[保存] RESULT → RankingService.onRunFinished → ResultOnlineView{kind:'ranked', rank:'1'}
        → TopGhostService.offer(board, mode, bestMs, game.pbGhostData(), meta)
           ├ 自分の lb 記録 = bestMs を確認 / 板の先頭が自分 / 既存 ghost より速い
           ├ HDAG を decode → duration と bestMs の差 ≤ TIME_TOLERANCE 0.15 s
           └ encodeTopGhost(15 Hz HDAZ) ≤ MAX_CHARS 32000 → set(/v1/ghosts/b/m)
[取得] READY ごと（金ゴースト）/ ランキングの [👑 1位の走り]
        → TopGhostService.fetch(board, mode, meta, includeOwn)
           ├ メモリキャッシュ CACHE_TTL 120 s / 失敗 FAIL_TTL 15 s
           ├ get(/v1/ghosts/b/m) → decodeTopGhost(data, meta)（別コース / version は null）
           └ 名前は lb の現在名で上書き（topGhostName）
[再生] RankingPanel.watchTop → setup.ts watchTop → panel.close() → Game.openTopReplay
        → ReplayController.open({ origin:'top', tape:null, record: GhostPlayer, name, timeMs })
           → pose モード（一般車なし・スキン default 固定）
```

### 1.4 `RankingPanel.ts` の構造（`src/ui/RankingPanel.ts`、214 行）

- `RankingPanelSource`: `courseNames / load / hasName / myName / registerName / retry / watchTop?`。
- DOM: `menu-screen.ranking-screen > ranking-box` に タイトル・`ranking-head`（◀ コース ▶・モードタブ）・名前登録ボタン・`ranking-state`・`ranking-list`（スクロール）・`ranking-me`・アクションバー（↻ 更新 [R] / 👑 1位の走り [Y] / ✕ 閉じる [Esc]）。
- 行は `renderView` で **innerHTML 一括生成**（`.ranking-row` = `rk / nm / tm / dt` の 4 列 grid `4.2em 1fr 6em 3.6em`）。行ごとのイベントは無い。`RankRow` は `uid / name / timeMs / at / rank / me`（uid は保持済み）。
- 非同期の取り違え防止は `seq`（load / close で ++）。スピナーは `RANK_SPINNER_DELAY 300 ms` 後。
- キー: ← → コース、↑ ↓ / M モード、R 更新、Y 1 位の走り、Esc / L 閉じる。
- 開く場所: COURSE_SELECT（`L` / トロフィー）と RESULT（`L` / ボタン）。どちらも `ReplayController.canOpen()` の `FROM = ['result','wrecked','courseSelect']` に含まれる。
- 現状、1 位リプレイ後は**ランキングは閉じたまま**（`panel.close()` してから open。戻り先は下の状態のみ）。
- **スキン表示は現状ランキング行に存在しない**（lb にスキン情報が無い）。→ Q5。

### 1.5 リプレイ側（`core/ReplayController.ts` / `gameplay/ReplaySession.ts`）

- `ReplaySource = { origin: 'last'|'pb'|'top', course, mode, tape, record, timeMs, outcome, name? }`。`tape: null` なら pose モード。
- `open()` は `fsm.suspend('replay')`、`close()` は `fsm.resume()`。表示コースと違うコースなら先に `loadCourse(i, 'courseSelect')`（＝RESULT から別コースを見ると戻り先は COURSE_SELECT）。
- `note()`: `origin === 'top'` → `👑 1ST 名前 1:01.234`。`enter()`/`exit()` で `origin === 'top'` のときスキンを `default` に固定・解除。
- 透かし: `ui/watermark.ts` の `WatermarkSubject.origin` に `'top'`（`👑 名前 タイム`）。

---

## 2. Firebase スキーマ ＆ `database.rules.json` 変更案

### 2.1 保存形式の比較（Q1）

| 観点 | A: HDAZ を全員分（推奨） | B: HDAZ ＋ 入力テープ HDAR | C: 入力テープのみ |
|---|---|---|---|
| 1 件のサイズ（60 s） | ≈ 13 000 文字（最大 120 s ≈ 26 400） | ≈ 13 000 ＋ 4 000〜9 000 文字 | ≈ 4 000〜9 000 文字（2〜5 KB/分 base64） |
| 再生品質 | 位置再生（一般車なし・ステア推定） | 一般車・接触・火花まで完全再現、ずれたら位置へフォールバック | 完全再現。**ずれを検出できない**（照合用の位置記録が無い）→ 物理調整後は別の走りに見える |
| アプリ更新への耐性 | 強い（物理に依存しない） | 強い（フォールバックあり） | 弱い（`tuning` 変更で全件壊れる） |
| 既存コード流用 | `encodeTopGhost` / `decodeTopGhost` / pose 再生をそのまま | ＋ `decodeTape`・live 再生（PB と同じ） | live 再生のみ |
| 書込時の前提 | ローカル PB ゴースト（HDAG）が記録と一致 | ＋ PB テープ（`tape.timeMs === timeMs`） | PB テープ |
| ルール変更規模 | 新パス 1 つ ＋ lb に `rp` | A ＋ `tape` 子 1 行 | A と同程度 |
| 帯域（観戦 1 回） | 13〜26 KB | 17〜35 KB | 4〜9 KB |
| 不正記録対策 | 位置と時間の整合は目視で確認可能 | 同左 | 入力列は不正の判別がしにくい |

→ **A（推奨）**: 1 位ゴーストと同じ形式で実績・テスト済み。ルールには `tape` 子を**予約（任意・≤ 16 000 文字）**しておき、B への移行をデプロイなしで可能にする。

### 2.2 スキーマ

```
/v1/lb/{board}/{mode}/{uid}      // 既存＋2 フィールド（一覧・軽量）
  { name, timeMs, splitsMs?, at, appVersion, input?, mp?,
    rp?: number,                 // NEW: /v1/runs に保存済みの走りの timeMs（= timeMs のときだけ「リプレイあり」）
    sk?: string }                // NEW（Q5=A のとき）: その記録の走りのスキン ID

/v1/runs/{board}/{mode}/{uid}    // NEW: 走り本体（押したときだけ 1 件取得）
  { timeMs: number,              // lb の timeMs と一致した時点で書かれたもの
    at: server timestamp,
    fmt: 'HDAZ1',                // 形式（将来 'HDAZ2' 等）
    data: string,                // HDAZ base64（16〜32000 文字）
    skin?: string,               // 再生時のスキン
    tape?: string }              // 予約（Q1=B のとき HDAR base64、16〜16000 文字）
```

- `name` は runs に持たない（名前変更で古くならないよう、表示名は一覧行の `name` を使う）。
- `rp` は SubmitQueue の新記録送信（`set` で全体上書き）で**自動的に消える** → 新記録の走りがアップロードされるまで ▶ はグレー。名前変更（`update` で `name` のみ）では消えない。

### 2.3 `database.rules.json` 差分案

**(1) `/v1/lb/$board/$mode/$uid` に子を 2 つ追加**（`$other: false` の手前）:

```json
"rp": {
  ".validate": "newData.isNumber() && newData.val() === newData.parent().child('timeMs').val()"
},
"sk": {
  ".validate": "newData.isString() && newData.val().matches(/^[a-z0-9]{1,16}$/)"
}
```

- `rp` だけの更新は既存条件「`timeMs`・`at` 不変」に該当するので `.write` / `.validate` の変更は不要。
- `sk` はスキン追加のたびにルールを変えないよう ID 書式だけを検査（未知の ID はクライアントが default 扱い）。

**(2) `/v1/runs` を新設**（`ghosts` の後）:

```json
"runs": {
  "$board": {
    "$mode": {
      "$uid": {
        ".read": true,
        ".write": "auth != null && auth.uid === $uid && ($mode === 'timeattack' || $mode === 'survival') && root.child('v1/config/boards/' + $board + '/enabled').val() === true && (!newData.exists() || (newData.child('timeMs').val() === newData.parent().parent().parent().parent().child('lb/' + $board + '/' + $mode + '/' + $uid + '/timeMs').val() && (!data.exists() || newData.child('timeMs').val() < data.child('timeMs').val() || now - data.child('at').val() >= 60000)))",
        ".validate": "newData.hasChildren(['timeMs', 'at', 'fmt', 'data'])",
        "timeMs": { ".validate": "newData.isNumber() && newData.val() % 1 === 0" },
        "at":     { ".validate": "newData.val() === now" },
        "fmt":    { ".validate": "newData.val() === 'HDAZ1'" },
        "data":   { ".validate": "newData.isString() && newData.val().length >= 16 && newData.val().length <= 32000" },
        "skin":   { ".validate": "newData.isString() && newData.val().matches(/^[a-z0-9]{1,16}$/)" },
        "tape":   { ".validate": "newData.isString() && newData.val().length >= 16 && newData.val().length <= 16000" },
        "$other": { ".validate": false }
      }
    }
  }
}
```

ポイント:
- **`.read` は `$uid` にだけ付ける**（`$mode` には付けない）→ 板全体の一括ダウンロードはルール上不可能。「押したときだけ 1 件」を強制。
- lb との一致は `root` ではなく `newData.parent()…` で見る → 3.2 の**アトミック multi-path update**（runs ＋ lb/rp）でも、別々の書き込みでも通る。
- 上書きは「より速い」か「前回から 60 s 以上」（同タイムの再送・`tape` 追加用）。書き込めるのは本人の 1 件だけなので他人への影響なし。
- `!newData.exists()` で**本人による削除**を許可（3.5 の GC 用）。
- 期待される最大量: 1 件 ≤ 32 000 文字 ＋ `tape` 16 000。

### 2.4 デプロイ手順（**必須**）

1. `database.rules.json` を更新し、`MemoryBackend` の `LB_RULES` に同じ条件を反映（テストが通ること）。
2. **クライアントより先にルールを投入**: `firebase deploy --only database`（README「オンライン機能のセットアップ」と同じ）。
   - 旧ルールのまま新クライアントが動くと、`lb/.../rp` が `$other: false` で拒否され **multi-path update 全体が失敗**する（ゲームは止まらないが走りが保存されない）。
   - 新ルールは追加のみなので**旧クライアントへの影響なし**（旧クライアントは `rp` / `sk` を無視、`set` で `rp` を消すだけ）。
3. `/v1/config/boards` の変更は不要。
4. （Q2=A のとき）`scripts/prune-runs.mjs` を必要に応じて手動実行（Admin SDK、サービスアカウント鍵はリポジトリに入れない）。
5. docs/SPEC.md 15.5（スキーマ）・15.8（ルール）・15.10（容量）に本節を反映。

### 2.5 容量・帯域の見積もり（Spark: 保存 1 GB / DL 10 GB/月）

| 項目 | 見積もり |
|---|---|
| 一覧を開く（50 行） | 既存 ≈ 6 KB ＋ `rp`/`sk` ≈ 1 KB。**ゴースト本体はゼロ** |
| ▶ 1 回 | 13〜26 KB（同じ行の 2 回目以降はメモリキャッシュ） |
| 保存量（Q2=A、prune あり） | 4 コース × 2 モード × 50 人 × ≤ 26 KB ≈ **10 MB** |
| 保存量（prune なしの最悪） | 上位 50 に一度でも入った人数 × 板数 × 26 KB（1 000 人でも ≈ 200 MB 未満） |
| DL 上限換算 | 10 GB / 20 KB ≈ **50 万回観戦/月** |

---

## 3. 保存・取得・キャッシュ・再生の接続設計

### 3.1 新モジュール `src/online/ranking/runReplays.ts`（Three.js 非依存）

```ts
export const runPath = (board, mode, uid) => `/v1/runs/${board}/${mode}/${uid}`;
export interface RunRecord { timeMs: number; at: unknown; fmt: 'HDAZ1'; data: string; skin?: string; tape?: string }
export interface RunReplay { uid: string; timeMs: number; player: GhostPlayer; skin: SkinId | null; tape: ReplayTape | null }
export type RunFetch = { ok: true; run: RunReplay } | { ok: false; reason: 'none' | 'stale' | 'broken' | FailReason };

export class RunReplayService {
  offer(args: RunOfferArgs): Promise<'sent' | 'skip' | 'failed'>;   // 3.2
  fetch(board, mode, uid, timeMs, meta): Promise<RunFetch>;          // 3.3
  removeOwn(board, mode): Promise<void>;                              // 3.5
  invalidate(board, mode, uid?): void; clear(): void;
}
```

- `encodeTopGhost` / `decodeTopGhost` は `topGhost.ts` から再利用（HDAZ を共通化。ファイル移動はしない）。
- 定数は `src/config/online.ts` に `RUNS` を追加（ハードコード禁止）:

```ts
export const RUNS = {
  KEEP_TOP_N: 50,          // この順位以内のときだけアップロード（= RANK_TOP_N、一覧に出る範囲）
  DROP_MARGIN: 0,          // 自分の順位が KEEP_TOP_N + これを超えたら自分の走りを削除（GC）。確定: 圏外（51 位以下）で即削除
  MAX_CHARS: 32000,        // data 上限（rules と一致）
  TAPE_MAX_CHARS: 16000,   // 予約（rules と一致）
  FORMAT: 'HDAZ1',
  CACHE_MAX: 8,            // デコード済みの保持件数（LRU、1 件 ≈ 60 KB）
  FAIL_TTL: 15_000,        // 失敗・'none' の再試行間隔
  RESEND_MIN: 60_000,      // 同タイム再送の最小間隔（rules と一致）
};
```

### 3.2 保存（アップロード）

```
RESULT → RankingService.onRunFinished → view{kind:'ranked', rank, improved, bestMs}
  setup.ts resultShown の onView に追加:
  if ranked && bestMs !== null && rank が数値 && Number(rank) <= RUNS.KEEP_TOP_N && !run.mp:
     runReplays.offer({ board, mode, timeMs: bestMs, pbGhost: game.pbGhostData(course, mode),
                        pbTape: game.pbTapeData(course, mode) /* Q1=B のみ */, skin, meta })
  （rank === '1' の既存 topGhosts.offer は残す）

RunReplayService.offer:
  1. 名前あり・オンライン有効・接続 OK（でなければ 'skip' / 'failed'）
  2. pbGhost を GhostPlayer.decode → |duration − timeMs/1000| ≤ TOP_GHOST.TIME_TOLERANCE（違えば 'skip'：
     別端末の記録など、ローカルにその走りが無い）
  3. get(lbPath) → own.timeMs === timeMs（違えば 'skip'）。own.rp === timeMs なら送信済み → 'skip'
  4. encodeTopGhost(g) ≤ RUNS.MAX_CHARS
  5. アトミック更新（1 回の書き込み）:
     update('/v1', { [`runs/${b}/${m}/${uid}`]: { timeMs, at: SERVER_TIMESTAMP, fmt, data, skin },
                     [`lb/${b}/${m}/${uid}/rp`]: timeMs })
  6. 成功 → RankingClient.invalidate(board, mode)、自分の行キャッシュ破棄
```

- 失敗は致命的でない（ログのみ）。オフライン時はキューに積まず、次回 3.5 のバックフィルで拾う。
- ルーム対戦の記録（`mp`）は既存の 1 位ゴーストと同じく送らない（ローカル PB ゴーストと一致しないことが多いため）。

### 3.3 取得（▶ を押したとき）＋メモリキャッシュ

```
RankingPanel 行の ▶（row.hasRun = rp === timeMs）
  → src.watchRow(courseIndex, mode, row)
  → setup.ts:
       ① row.me かつ ローカル PB（SaveStore の best === row.timeMs）→ 通信なしで game.openPbReplay 相当
          （入力テープがあれば live 再生）。
       ② それ以外: RunReplayService.fetch(board, mode, row.uid, row.timeMs, meta)
            ├ キャッシュ key = `${board}/${mode}/${uid}@${timeMs}`（タイムが変われば別キー＝古い走りを出さない）
            ├ hit（成功）→ 即返す。hit（失敗・'none'）かつ FAIL_TTL 内 → 即失敗
            ├ in-flight Promise を key ごとに共有（連打・二重取得防止）
            ├ get(runPath) ※ ONLINE_OP_TIMEOUT 8 s
            ├ null → 'none' ／ rec.timeMs !== row.timeMs → 'stale' ／ decodeTopGhost(data, meta) が null → 'broken'
            └ 成功 → LRU（CACHE_MAX 8）に格納
       ③ 結果到着時に `panel.open && 同じ seq && game.replay.canOpen()` を再確認 → 違えば破棄
       ④ game.openRankReplay(courseIndex, mode, { rank, name, timeMs, player, skin, uid },
                             { onClosed: () => reopenRanking(snapshot) })
```

- 1 位の行で `rp` が無い場合（旧仕様で `/v1/ghosts` にだけある 1 位ゴースト）は、既存 [👑 1位の走り] ボタンでこれまでどおり見られる。行の ▶ はグレー（Q3）。
- `RankingClient`（`Ranking.ts`）の変更: `rankRows` で `hasRun: e.rp === e.timeMs`・`skin: e.sk` を `RankRow` に追加。自分が圏外のときの `get(lbPath)` 結果からも `myHasRun` を `BoardView` に持たせる。オフライン時のキャッシュ表示でも、走りがメモリキャッシュにある行だけ ▶ を有効にする。

### 3.4 リプレイ再生への接続

| 変更点 | 内容 |
|---|---|
| `gameplay/ReplaySession.ts`（純粋 TS） | `ReplayOrigin` に `'rank'` を追加。`ReplaySource` に `rank?: number`・`skin?: SkinId` を追加（`name` は既存）。再生ロジックは不変（`tape: null` → pose）。 |
| `core/ReplayController.ts` | `open(src, opts?: { onClosed?: () => void })`。`close()` は `const cb = this.onClosed; this.onClosed = null; fsm.resume(); cb?.()`（状態変更など close 以外で抜けたときは呼ばない）。`note()`: `'rank'` → rank 1 は `👑 1ST 名前 1:01.234`、それ以外 `🏁 3位 名前 1:02.345`。`enter/exit` のスキン固定条件を `origin === 'top' \|\| origin === 'rank'` に広げ、`src.skin ?? 'default'` を使う。 |
| `core/Game.ts` | `openRankReplay(index, mode, run, opts)` を追加（`openTopReplay` と同形）。 |
| `ui/watermark.ts` | `WatermarkSubject.origin` に `'rank'`、`rank?: number`。2 行目: `BAYSIDE HIGHWAY · #3 名前 1:02.345`（rank 1 は既存の 👑 表記）。`ReplayController.subject` で `rank` を渡す。 |
| フォトモード | 変更なし（`subject` 経由で透かしに順位・名前・タイム・コース名が入る）。 |

### 3.5 古い記録のバックフィルと GC

- **バックフィル**（Q2 推奨に含む）: ランキング画面で自分の行が `hasRun = false` かつ順位 ≤ `KEEP_TOP_N` かつローカル PB ゴーストが一致するとき、裏で `offer` を 1 回だけ試す（セッションごとに板×モード 1 回）。→ 既存プレイヤーの「過去の PB」も、本人が次に開いたとき自動で見られるようになる。ローカルに無い記録（別端末・データ消去・本機能より前に PB ゴーストが上書き済み）は**永久にグレー**のまま。
- **本人による GC**: `RankingClient.board` で自分の順位が `KEEP_TOP_N + DROP_MARGIN` を超え、自分の lb に `rp` があるとき、`update('/v1', { runs/…/uid: null, lb/…/uid/rp: null })` を 1 回。
- **管理スクリプト**（任意）: `scripts/prune-runs.mjs` — 各板×モードの lb 上位 `KEEP_TOP_N` 以外、または `runs.timeMs ≠ lb.timeMs` の runs を削除。

### 3.6 ステート遷移（suspend / resume）

```
COURSE_SELECT or RESULT
  └ [ranking overlay 表示中] ─ ▶ 押下 ─→ 行 busy（取得中）
        ├ 失敗 → 行に「!」・ranking-state にメッセージ（ランキングは開いたまま）
        └ 成功 → snapshot = { course, mode, scrollTop, focusUid } を保持
                 → panel.close() → ReplayController.open(src, { onClosed })
                      （別コースなら loadCourse(i,'courseSelect') → 戻り先は COURSE_SELECT）
                 → fsm.suspend('replay') ── REPLAY（カメラ・シーク・フォト）
                 ← Esc / ✕ → close() → fsm.resume()（下の状態は再 enter されない：二重保存・送信なし）
                 → onClosed → panel.show(course, mode, { restore: snapshot })
                     （RANK_CACHE_TTL 内ならキャッシュ表示＝再取得なし、scrollTop と focusUid の行を復元）
```

- リプレイ中に PAUSE 等の別状態へは行けないので、`onClosed` が呼ばれない経路は「状態変更で REPLAY が抜けた」場合のみ（その場合ランキングは開かない）。
- `panel.show` の restore 中は名前登録ダイアログの自動表示（`openRanking` 内の `askName`）を出さない。

---

## 4. UI レイアウト・ファイル一覧・テスト計画

### 4.1 行レイアウト

**PC（幅 640 px の box）**

```
┌ rk ─┬ skin ┬ name ───────────────┬ time ────┬ date ┬ ▶ ─┐
│  1  │  ■   │ DRIVER-1234         │ 1:01.234 │12/10 │ [▶] │
│  2  │  ■   │ たろう（YOU）        │ 1:02.000 │12/12 │ [▶] │
│  3  │      │ OLDPLAYER           │ 1:03.500 │ 9/02 │ [·] │ ← 古い記録: グレー
└─────┴──────┴─────────────────────┴──────────┴──────┴─────┘
grid-template-columns: 3.6em 14px 1fr 6em 3.6em 44px
```

**スマホ横（`@media (max-height: 430px)`、高さ 360〜430 px）**

```
grid-template-columns: 2.6em 12px 1fr 5.4em 44px   （date 列を非表示）
行の高さ min 36px（@media (pointer: coarse) は 40px）、▶ は 44×36 px の当たり判定・見た目 32×28 px
```

- ▶ は**行の右端の専用列**（名前・タイムと 8 px 以上離す）。行そのものはタップしても何もしない（スクロール中の誤タップ防止）。`touch-action: pan-y` のまま、ボタンは `click`（スクロールした場合はブラウザがクリックを出さない）。
- 状態: 有効 `▶`（シアン背景）／グレー `·`（`aria-disabled`、opacity 0.25、押しても無反応）／取得中（小スピナー、他の ▶ も一時的に無効）／失敗 `!`（2 s 後に ▶ に戻る）。
- 横画面の縦方向の詰め: タイトル 16 px・`select-help` 非表示・`ranking-list { max-height: calc(100vh - 170px - var(--sat) - var(--sab)) }` で 360 px 高でも 5 行以上見える。アクションバーは 1 行（「👑 1位の走り」はアイコン＋短縮ラベル）。
- スキン列: 12〜14 px の色チップ（`config/skins.ts` の色）。`sk` が無い行は空欄（Q5）。
- キーボード: 既存（← → コース、↑ ↓ / M モード、R、Y、Esc / L）は**変えない**。追加: `Tab` / `Shift+Tab` で行フォーカス移動（フォーカスリング）、`Enter` / `P` でフォーカス行を再生。
- イベントは `ranking-list` に 1 つだけ（`data-i` で行を特定する委譲）。`innerHTML` 一括生成の現構造を維持。

### 4.2 ローディング・フォールバック文言

| 状況 | 表示 |
|---|---|
| 取得中（300 ms 以降） | 行の ▶ がスピナー、`ranking-state`: 「DRIVER-1234 の走りを読込中…」 |
| `'none'` / `'stale'` | 「この記録のリプレイはありません」→ その行をグレーに更新 |
| `'broken'` | 「リプレイデータを読み込めませんでした」→ グレー |
| `offline` / `timeout` | 「オフライン — リプレイを取得できません」（キャッシュ済みの行は再生可） |
| `error` / `denied` | 「取得できませんでした [再試行]」 |
| 取得完了時に画面が変わっていた | 何もしない（seq で破棄） |

### 4.3 変更・新規ファイル一覧

| 区分 | ファイル | 内容 |
|---|---|---|
| 新規 | `src/online/ranking/runReplays.ts` | `RunReplayService`（offer / fetch / LRU / removeOwn）、`runPath` |
| 新規 | `tests/runReplays.test.ts` | 4.4 |
| 新規（任意） | `scripts/prune-runs.mjs` | 管理者用 GC（Q2） |
| 変更 | `database.rules.json` | 2.3 |
| 変更 | `src/online/backend/MemoryBackend.ts` | `LB_RULES` に runs / rp / sk、runs の板単位読み取りを拒否 |
| 変更 | `src/online/mock.ts` | mock の上位行に `rp` と合成 HDAZ（`mockTopGhostData` 流用）、一部の行は `rp` なし（古い記録） |
| 変更 | `src/config/online.ts` | `RUNS` 定数 |
| 変更 | `src/online/ranking/Ranking.ts` | `RankRow.hasRun / skin`、`BoardView.myHasRun`、GC トリガ |
| 変更 | `src/online/ranking/submitQueue.ts` | `LbEntry.rp? / sk?`（Q5=A なら送信時に `sk`） |
| 変更 | `src/online/OnlineStore.ts` | （Q5=A）`PendingEntry.skin?` |
| 変更 | `src/online/setup.ts` | offer の接続、`watchRow`、`reopenRanking`、バックフィル |
| 変更 | `src/ui/RankingPanel.ts` | ▶ 列・行状態・`show(…, { restore })`・`watchRow`・キー |
| 変更 | `src/ui/styles.css` | 行 grid、▶ ボタン、`max-height: 430px` 調整 |
| 変更 | `src/gameplay/ReplaySession.ts` | `ReplayOrigin 'rank'`、`rank? / skin?` |
| 変更 | `src/core/ReplayController.ts` | `onClosed`、`note()`、スキン |
| 変更 | `src/core/Game.ts` | `openRankReplay`、（Q1=B）`pbTapeData` |
| 変更 | `src/ui/watermark.ts` | `'rank'` 行 |
| 変更 | `docs/SPEC.md` / `README.md` | 15.5 / 15.8 / 15.10、デプロイ順序 |

### 4.4 テスト計画（Vitest、PowerShell から `npm test`）

| テスト | 確認内容 |
|---|---|
| `tests/runReplays.test.ts`（ルール・MemoryBackend） | 本人以外の書込拒否／lb の timeMs と不一致は拒否／より遅い上書き拒否・60 s 後の同タイム再送は可／`data` 15・32 001 文字拒否／`$other` 拒否／本人削除可／**板単位の読み取り拒否・個別読み取り可**／runs＋rp のアトミック更新が通る／旧形式（rp なし）の lb 書込は従来どおり通る |
| 同（offer） | 名前なし・順位 > 50・mp・ゴースト時間不一致・lb 不一致・送信済み（rp 一致）・サイズ超過で `'skip'`／成功で runs と rp が書かれる／オフラインで `'failed'` かつ例外なし |
| 同（fetch） | キャッシュ hit で backend 呼び出し 0／in-flight 共有で 2 連打でも get 1 回／LRU 9 件目で最古が消える／`'none'`・`'stale'`・`'broken'`・失敗の FAIL_TTL／別コース・version の data を拒否 |
| `tests/ranking.test.ts` | `rankRows` が `hasRun`（`rp === timeMs` のみ true、rp 欠落・不一致は false）と `skin` を返す／名前重複の dedupe 後も保持行の値が正しい |
| `tests/replayFlow.test.ts` | `origin: 'rank'` の note（1 位は 👑、他は順位）／スキン適用と解除／`onClosed` が close() でだけ呼ばれ、状態変更で抜けたときは呼ばれない |
| `tests/watermark.test.ts` | `'rank'` の 2 行目（`#3 名前 タイム`） |
| 手動確認 | `npm run dev` に `?online=mock`: 一覧で ▶／グレーが混在、▶→リプレイ（カメラ切替・シーク・フォト・透かし）→ Esc でランキングが同じコース・モード・スクロール位置に戻る。DevTools のスマホ横（667×375・844×390・915×412）で行が潰れず ▶ が押せること。ネットワークタブで一覧表示時に runs を読んでいないこと。オフライン化して失敗表示。 |
| 型・ビルド | `npm run build` |

---

## 5. 非対象

- ルーム対戦（`mpRace`）中・MP_RESULT からの観戦（既存リプレイと同じく対象外）。
- 他プレイヤー同士の走りを重ねて再生（複数ゴースト同時表示）。
- 古い 2 位以下の記録の復元（サーバにもローカルにも無いものは不可能）。

---

## 6. リスク

| リスク | 対策 |
|---|---|
| ルール未デプロイで新クライアント配布 | 2.4 の順序。失敗しても `offer` は `'failed'` を返すだけ |
| 位置データの改ざん（本人の uid の範囲） | 本人の lb 記録と同タイムでしか書けない。中身の妥当性はサーバで検証しない（既存 1 位ゴーストと同じ水準） |
| 保存量の増加 | KEEP_TOP_N ゲート＋本人 GC＋任意の prune スクリプト。最悪でも 2.5 の見積もり |
| ローカル PB と別の走りを送る | 時間一致（≤ 0.15 s）と lb timeMs 一致の二重チェック |

---

## 7. 決定事項（**Q1〜Q5 すべて A で確定**）

| 項目 | 確定 |
|---|---|
| Q1 保存形式 | **A**: HDAZ（位置）のみ。`tape` はルールに予約のみ |
| Q2 保存範囲 | **A**: 上位 50 位以内のみアップロード、圏外（51 位以下、`DROP_MARGIN = 0`）で本人端末から削除、ローカルの既存 PB は自動バックフィル |
| Q3 ボタン配置 | **A**: 行右端の ▶ 専用列（44 px）、`rp` のない古い記録はグレー `·`（押しても無反応） |
| Q4 戻り先 | **A**: `resume` 後、同じコース・モード・スクロール位置でランキングを再表示 |
| Q5 スキン | **A**: lb に `sk`・runs に `skin`。一覧に色チップ、リプレイはそのスキン。表示名・順位・タイム・透かしも対象プレイヤーに合わせる |

以下は検討時の選択肢（記録用）。

### Q1. 保存形式
- **A（推奨）**: `HDAZ`（位置）のみ。1 件 13〜26 KB、既存コード流用、物理変更に強い。ルールに `tape` を予約。
- B: HDAZ ＋ 入力テープ。一般車・接触まで完全再現（+4〜9 KB/件）。PB テープがある走りのみ。
- C: 入力テープのみ。最小だがずれ検出不可、物理調整で壊れる。

### Q2. 保存範囲（肥大化防止）
- **A（推奨）**: 上位 50 位以内のときだけアップロード（プレイヤーごとに最新 PB 1 件を上書き）＋圏外に落ちたら本人が削除＋ランキングを開いたときのバックフィル。prune スクリプトは任意。
- B: 順位に関係なく全員の最新 PB を保存（自分の圏外の行も再生可、容量は人数比例）。
- C: 上位 10 位のみ（最小容量、11〜50 位はグレー）。

### Q3. 再生ボタンの配置と古い記録の表示
- **A（推奨）**: 行右端の専用 ▶ 列（44 px）。古い記録はグレーの `·`（列は維持して整列を崩さない）。
- B: 行全体タップで確認シート（▶ 再生／キャンセル）。誤タップは無いが 1 操作増える。
- C: A と同じ列だが、古い記録はボタン非表示（空欄）。

### Q4. リプレイ終了後の戻り先
- **A（推奨）**: ランキングを同じコース・モード・スクロール位置で自動再表示（続けて別の人を見られる）。
- B: 下の画面（COURSE_SELECT / RESULT）に戻るだけ（現在の 👑 1位の走りと同じ）。

### Q5. スキン表示
- **A（推奨）**: 新記録送信時に lb に `sk`、runs に `skin` を保存。一覧に色チップ、リプレイはそのスキンで再生（古い記録はチップなし・default）。
- B: 一覧には出さず、リプレイのみ runs の `skin` を反映。
- C: スキンは扱わない（リプレイも default 固定、現状の 1 位リプレイと同じ）。
