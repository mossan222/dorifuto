# HIGHWAY DRIFT ATTACK（仮称）詳細仕様書（SPEC）

> 版: v1.2（2026-12-12 立体交差・スカイライン v3。v1.1 2026-12-11 スリル要素追加、v1.0 同日全面改訂） / 対象: Webブラウザ（PC・キーボード主体＋スマホのタッチ操作（3.8）、ゲームパッドは Phase 4 任意）
> 本書の数値はすべて **初期値**。`src/config/*.ts` に集約し、`?debug=1` の lil-gui パネルから実行時に調整できること。
> コースの座標・配置データは `src/courses/`（旧 `src/stages/` と同じ「データ」扱い）に置く。

### 改訂履歴

| 版 | 内容 |
|---|---|
| v0.1 / v0.2 | 「限界ドリフト・ミリ単位パーキング」（旧仕様。git 履歴を参照） |
| v1.0 | **ゲーム性を「高速道路ドリフト・タイムアタック」へ全面転換**。パーキング判定・停車確定・旧ステージを廃止し、スプライン高架コース／ボタン式ドリフト＋3段階ミニターボ／決定論的トラフィック＋ニアミス・ブースト／加速ゲート／チェックポイント差分／ゴースト／スピード演出／プロシージャルSE を新設 |
| v1.1 | **スリル要素を追加（11章）**: 耐久 HP=2 とクラッシュ／コースジャンプ（空中状態）／コースアウト（危険区間・ジャンプ・ガードレール突破）／低確率の暴走族イベント／ヘアピン（R55〜75）とウォール・ニアピン。新状態 `WRECKED`、`MIN_RADIUS` 60→50 m、ミッドタウン・スカイラインのレイアウトを v2 に変更（8.3, 8.4） |
| v1.2 | **立体交差とスカイライン v3**: スプラインをタートルの正確な接線による 3 次 Hermite に変更（2.3）。ヘアピンを「同方向 arc の連続」で判定（2.8-9）。2.8-5 を分離（5a）・立体交差（5b）・ガントリー（5c）に分割。スカイラインを 360° JCT ループ（自分の進入路の上を越える）入りの v3 に変更（8.4）。ボットの `AP_GRIP_MARGIN` 0.9→0.8（5.8） |

### 本書で確定した前提（変更したい場合はここを直してから実装する）
1. ドリフトは **ボタン式（Space / Shift 長押し＋ステア）**。旧仕様の「スリップ角で自動突入」「サイドブレーキで90°旋回」は廃止。
2. 物理は旧来どおり **XZ 平面の 2D**。標高・勾配・バンクは **見た目のみ**（速度・挙動に影響しない）。**例外**: ジャンプ中の空中高さ `h` は gameplay 側で 1 次元に積分する（11.2）。トラック標高とは結合せず、平面物理は「空中モード」に切り替わるだけ。
3. 一般車は **キネマティック**（`s(t) = s0 + v·t` の時間関数＋接触時の小さな押され量）。プレイヤーに反応して避けたりはしない。暴走族（11.4）も同じく時間関数（蛇行は `d(t)` の正弦）。
4. タイム比較は **自己ベスト（PB）走行のスプリット** と行う。ゴーストも PB 走行を再生する。
5. 走行の終わり方は `goal` / `dnf` / `crash`（HP 0）/ `courseOut` の 4 種。`crash` と `courseOut` は **`WRECKED` 状態** に入り、記録は保存せず、`R`／タップで即リトライする（11章）。

---

## 0. 概要・技術スタック・共通規約

### 0.1 コンセプトと1プレイの流れ
- ジャンル: 3Dアーケード・高速道路ドリフト・タイムアタック（マリオカート的なドリフト＆ブーストの爽快感 × 首都高的な高架・ビルの谷間・一般車のすり抜け）。
- 1プレイ **30〜50秒** の区間タイムアタック（スプリント：スタート→ゴール／ラップ：1周）。
- 流れ: `READY`（3・2・1・GO、約1.35s）→ `PLAYING`（計測）→ ゴール通過で `FINISH`（自動走行で減速、約1.2s）→ `RESULT`。**どの状態でも `R` で1フレーム以内に READY へ戻る**。
- 勝ち筋: カーブはドリフトでインを攻めてミニターボを溜め、出口で解放 → 加速ゲートへ繋ぐ → 一般車の横をすり抜けて NEAR MISS ブースト → チェックポイントで緑（PB比マイナス）を出し続ける。
- リスク（v1.1、11章）: 一般車への強い衝突 2 回（トラック・暴走族は 1 回）で `CRASH!`、危険区間からのはみ出し・ジャンプでの高欄越え・ガードレール突破で `COURSE OUT!`。ガードレールすれすれ（ウォール・ニアピン）、ジャンプの綺麗な着地、まれに現れる暴走族のすり抜けが追加のブースト源。

### 0.2 技術スタック

| 項目 | 採用 | 備考 |
|---|---|---|
| 言語/ビルド | TypeScript (strict) + Vite | 流用 |
| 3D | Three.js（素の命令型） | 流用。R3F 不採用（固定ステップと即リトライの厳密制御のため） |
| 物理 | 自作アーケード車両物理（2D） | 流用＋改修（3章） |
| コース | 自作 Catmull-Rom（centripetal）＋弧長テーブル（純粋TS） | 新規（2章）。Three.js の `CatmullRomCurve3('centripetal')` と同一式 |
| 衝突 | 壁=トラック座標系 / 一般車=OBB(2D SAT) | `math2d.obbContact` 流用 |
| UI | DOM + CSS オーバーレイ | 流用 |
| サウンド | Web Audio API プロシージャル | 新規（7章）。外部音源ゼロ |
| テスト | Vitest | 流用 |
| デバッグ | lil-gui（`?debug=1`） | 流用＋項目差し替え |
| 保存 | localStorage | PB・スプリット・ゴースト・設定 |
| アセット | Kenney City Kit Commercial / Roads（CC0, `public/models/city/`） | 流用＋使用モデル追加 |

### 0.3 共通規約
- **単位**: 1 unit = 1 m、角度は内部 rad／表示 deg、時間 s、速度 m/s（表示は km/h = ×3.6）。
- **座標系**: Three.js 標準（Y-up・右手系）。物理は XZ 平面。
- **ヨー角 θ**: `object.rotation.y` と一致。`forward = (sinθ, cosθ)`、`right = (-cosθ, sinθ)`（XZ）。**右旋回で θ は減少**。ステア入力 `+1 = 右`。（すべて旧仕様から流用）
- **トラック座標**: コース中心線上の弧長 `s`（m）と横オフセット `d`（m、**進行方向右が +**）。中心線の向き `ψ(s)` は θ と同じ規約、接線 `t = (sinψ, cosψ)`、右法線 `n = (-cosψ, sinψ)`。曲率 `κ = dψ/ds`（右カーブで κ < 0）、半径 `R = 1/abs(κ)`。
- **車線番号**: 左端が `lane 0`。車線中心 `laneCenter(i) = (i - (N-1)/2) · LANE_WIDTH`（N = 基本車線数）。この式は合流用の追加車線 `i = -1`（左）/ `i = N`（右）にもそのまま使う。
- **進行度**: `sU` = アンラップ済み s（周回コースで L を跨いでも単調）。ゴール判定・スプリット・ゴーストのライブ差分はすべて `sU` 基準。
- **決定論**: 物理は固定 dt=1/120 s、一般車は時間の関数、乱数はシード付き `mulberry32`（流用）。**同一入力列 → 同一結果**（同一JSエンジン内）をテストで保証する。ゴーストは入力ではなく位置を記録するので、チューニング変更後も再生可能。
- **ロジックとレンダリングの分離**: `src/physics/`（`physics/track/` を含む）と `src/gameplay/` は Three.js 非依存の純粋 TS。変更時は `tests/` を更新する（CLAUDE.md のルールを継続）。
- **GC 抑制**: 固定ステップ・毎フレーム処理での配列／Vector3 生成禁止（`out` 引数・モジュールスコープ一時変数を再利用）。

### 0.4 既存コードからの流用／改修／削除マッピング

| 既存ファイル | 判定 | 新しい役割・変更点 |
|---|---|---|
| `src/main.ts` | 改修 | `?course=N`（`?stage=N` は互換エイリアス）、`?ghost=0` `?traffic=0` `?bot=1`。アセット事前ロードに高速道路用モデルを追加 |
| `src/core/Game.ts` | 大改修 | 判定系を除去。Course/Track/TrackTracker/Traffic/Boost/MiniTurbo/Ghost/EventBus を保持。描画ポーズに y・ピッチ・ロールを追加。固定ステップ・補間・`R` 即リトライの骨格は流用 |
| `src/core/StateMachine.ts` | 流用 | そのまま |
| `src/core/Input.ts` | 改修 | `handbrake` → `drift`（Space / ShiftLeft / ShiftRight）。Esc・Enter・G を追加。アナログ化ロジックは流用 |
| `src/core/TimeFx.ts` | 改修 | FINISH 時のスロー（6.10）と PAUSED の timeScale=0 |
| `src/core/EventBus.ts` | 新規 | 型付きイベント（1.5） |
| `src/physics/math2d.ts` | 流用＋追加 | `Pose2` 型を追加（旧 `ParkingJudge.CarPose` の置換）。`clipConvex` 等は残す（テスト済み・無害） |
| `src/physics/CarPhysics.ts` | 大改修 | グリップ走行の構造（前後/横速度分解・ヨー追従・横速度減衰・後退）は流用。サイドブレーキ旋回を削除。ドリフトをボタン式「横G指定型」に置換（3.4）。`PhysicsMods`（ブースト）入力を追加 |
| `src/physics/Collision.ts` | 改修 | 静止 OBB → **移動 OBB（一般車）**対応、相対速度・押され量・無視時間（4.7） |
| `src/physics/WallCollision.ts` | 新規 | トラック座標系のガードレール判定（2.9） |
| `src/physics/track/*` | 新規 | CatmullRom / PathBuilder / Track / TrackTracker（2章） |
| `src/gameplay/ParkingJudge.ts` `StopDetector.ts` `Scoring.ts` `DriftFinish.ts` | **削除** | ミリ単位判定・停車確定・ランク/スコア・ドリフトフィニッシュは廃止 |
| `src/gameplay/RunSession.ts` | 書き直し | 1走行の計測と統計（5.2） |
| `src/gameplay/` 新規群 | 新規 | `MiniTurbo` `Boost` `Traffic` `NearMiss` `Gates` `Timing` `Ghost` `Autopilot` |
| `src/config/tuning.ts` | 改修 | 3.2 の表に差し替え |
| `src/config/camera.ts` | 改修 | 6.1/6.2 |
| `src/config/lighting.ts` | 改修 | 長いコース向けにフォグ・影範囲を変更（6.9） |
| `src/config/palette.ts` | 追加 | 火花・ゲート・一般車・デッキ色など |
| `src/config/cityAssets.ts` | 追加 | 橋脚・道路標識・街灯の追加セット（8.5） |
| `src/config/ranks.ts` | **削除** | メダル時間はコースデータへ、色は palette へ |
| `src/config/` 新規 | 新規 | `track.ts` `boost.ts` `traffic.ts` `fx.ts` `audio.ts` `hud.ts` `autopilot.ts` `highwayCity.ts` |
| `src/stages/*` | **削除**（Phase 1 完了時） | `src/courses/*` に置換。Phase 0〜1 途中は「テストグラウンド」として一時存続 |
| `src/states/JudgeState.ts` `FailState.ts` | **削除** | |
| `src/states/ReadyState.ts` `PlayingState.ts` `ResultState.ts` | 書き直し | 1.2/1.4。`FinishState.ts` 新規、`PausedState` 等は Phase 4 |
| `src/render/Renderer.ts` | 改修 | `fitStage` 廃止（影範囲固定）、`follow(x,y,z,heading)`、オーバーレイパス（スピードライン） |
| `src/render/CarView.ts` | 改修 | **赤いスポーツカーの見た目・タイヤ回転・ステア切れ角・サスペンションロール/ピッチ・ブレーキランプは流用**。トラックの y/勾配/バンク、ドリフトホップ、排気口アンカーを追加。デバッグ時の判定枠表示は衝突箱表示に変更 |
| `src/render/car/CarMesh.ts` `proceduralCar.ts` | 流用＋追加 | `CarModel` に任意の `exhausts`（マフラー位置）を追加。塗装色・半透明（ゴースト）オプション。一般車バリエーション（バン・トラック）を追加 |
| `src/render/assetLoader.ts` `geometry.ts` `textures.ts` | 流用 | そのまま（テクスチャ追加のみ） |
| `src/render/StageBuilder.ts` | **削除**（Phase 1 完了時） | `CourseBuilder.ts` に置換（コース単位キャッシュの方式は流用） |
| `src/render/builders/CityLayout.ts` | 分割 | 汎用関数（`mulberry32` `rectPolygon` `polygonsOverlap` `yawToward`）を `layoutUtils.ts` へ移し、`generateCity`（StageDef 依存）は削除。新規 `HighwayCityLayout.ts`（純粋TS）を作成 |
| `src/render/builders/CityModels.ts` | 改修 | StageDef 依存を除去し HighwayCityLayout を入力に。**s 方向 200m チャンク単位で bake**（視錐台カリングを効かせる） |
| `src/render/builders/Buildings.ts` `Props.ts` | 流用 | GLB 欠落時のフォールバック |
| `src/render/builders/Road.ts` `ParkingSpot.ts` `GuidePaint.ts` | **削除** | 道路は `HighwayDeck.ts`、ゲート矢羽根は `GateView.ts` で新規 |
| `src/camera/CameraRig.ts` | 改修 | 追従・ドリフト時のヨー遅れ・横シフト・ロールは流用。y 追従、FOV 式、ドリー、シェイク合成を追加 |
| `src/debug/DebugPanel.ts` | 改修 | 項目を新パラメータに差し替え（9.6） |
| `src/ui/Hud.ts` `ResultScreen.ts` `format.ts` `styles.css` | 書き直し | 9章 |
| `tests/math2d` `collision` | 流用＋更新 | |
| `tests/carPhysics` | 更新 | サイドブレーキ旋回系テストを削除し、高速域・ドリフト系を追加 |
| `tests/cityLayout` | 置換 | `highwayCityLayout.test.ts` |
| `tests/parkingJudge` `scoring` `stopDetector` `driftFinish` `stage01` | **削除** | |
| `public/models/city/**` | 流用 | 追加ファイル不要（使用モデルを増やすだけ） |
| `kenney_city-kit-commercial_2.1/`（リポジトリ直下の原本） | 対象外 | 実行時は未使用。整理するかはユーザー判断（TASKS 0-5） |

---

## 1. ゲームループと状態遷移

### 1.1 ループ構造（流用）
- `requestAnimationFrame` → `realDt = min(now - last, 0.1)` → `simDt = realDt × timeScale` → アキュムレータで **固定 dt = 1/120 s** の `fixedUpdate` を最大 8 回 → `alpha = acc / dt` で描画補間。
- 補間対象: 車の `x, z, heading` と追跡中の `sU`（`deltaS` でラップ考慮）。描画用 y・ピッチ・バンクは補間後の `sU, d` からトラックを引いて求める。
- 一般車・ゴーストは「ゲーム時間 `t` の関数」なので、描画時は `t_render = t_prev + alpha·dt` で直接評価する（補間バッファ不要）。

### 1.2 状態一覧

| 状態 | 内容 | 入力 | 遷移 |
|---|---|---|---|
| `BOOT` | アセット事前ロード、AudioContext 生成（suspended） | - | 完了→`READY`（Phase 4 では `TITLE`） |
| `TITLE`（P4） | タイトル、背景で自動走行デモ | 任意キー（AudioContext.resume） | →`COURSE_SELECT` |
| `COURSE_SELECT`（P4） | コース一覧・PB・メダル | ←→ / Enter | →`READY` |
| `READY` | カウントダウン 3・2・1・GO（各 0.45 s）。車は停止、ステア・アクセルの空ぶかしのみ可。計測しない | ステア・アクセル | GO→`PLAYING` |
| `PLAYING` | 固定ステップ処理（1.4）。タイマー加算 | 全操作 | ゴール通過→`FINISH` / `elapsed ≥ timeLimit`→`FINISH`（DNF）/ HP 0・コースアウト→`WRECKED` / Esc→`PAUSED`（P4） |
| `WRECKED`（v1.1） | タイマー停止。クラッシュ（スピン・スロー）またはコースアウト（落下）演出の後、`CRASH!` / `COURSE OUT!` と `[R] / タップでリトライ` を表示。記録は保存しない（11.1, 11.3） | R / Enter / 画面タップ（どこでも）: 即リトライ | → `READY`（1.3） |
| `FINISH` | タイマー停止。入力を自動走行（Autopilot, 5.8）に切替えて減速。`FINISH!` とタイム・PB差を表示。NEW RECORD 時はスロー演出（6.10） | R / Enter（スキップ） | 1.2 s 後→`RESULT` |
| `RESULT` | リザルト表示。PB 更新時は保存（5.6）。背後で自動走行を継続 | R:リトライ Enter:次コース G:ゴースト切替 Esc:タイトル(P4) | |
| `PAUSED`（P4） | READY / PLAYING の上に重ねる（`StateMachine.suspend`。下の状態は exit も再 enter もしない）。timeScale=0、音はミュート、メニュー。タブが非表示になったら自動でポーズ | Esc / P:再開 R:リトライ O:設定 Q:タイトル（タッチは ❚❚ ボタン） | |

### 1.3 即リトライ（`R`、TITLE / COURSE_SELECT 以外の全状態で受付）
押下フレーム内で以下をすべて行い、同フレームで `READY` に入る（旧仕様の方式を流用）。
1. `resetCarState`（コース開始位置 `startS`・`startLane`・向き=ψ(startS)、速度 0）、`prev/pose` も同値に。
2. `TrackTracker.reset(startS)`、`RunSession.reset()`、`Timing.reset()`。
3. `Boost.reset()`、`MiniTurbo.reset()`、`NearMiss.reset()`、`Gates.reset()`、`Damage.reset()`（HP=2）、`Airborne.reset()`、`WallPin.reset()`、`run.outcome = 'running'`。
4. 通常プレイ（`?seed` 指定なし）は新しいランダムシードで一般車スケジュールを再生成（`RaceSim.reseedTraffic`、4.2）。暴走族の出現抽選もこのシードから行う（11.4）。`?seed=N` 指定時は再生成しない。その後 `TrafficSim.reset()`（押され量・接触フラグ・ニアミス状態を初期化）。
5. `GhostRecorder.clear()`、`GhostPlayer.seek(0)`。
6. `timeFx.reset()`、シェイク trauma=0、FOV キック=0、カメラを補間なしスナップ。
7. パーティクル・スキッドマーク・アフターファイア・ダメージ煙・破片・落下演出を全消去（車体の表示・姿勢も戻す）。
8. 入力アナログ値ゼロ化（押しっぱなしのキーは保持）、`acc = 0`。
9. オーディオ: ループ音のゲインを 30 ms で 0 へ、ワンショットは停止。
10. HUD・ポップアップ・リザルト非表示、EventBus に `retry` を発行。

### 1.4 PLAYING の固定ステップ処理順序（1 ステップ = 1/120 s）
```
 1. input.sample(dt)                              // アナログ化（流用）
 2. boost.mods(out mods); mods.airborne = air.airborne            // capBonus·env, accel·env（3.7）／空中モード（11.2）
 3. stepCar(car, input.drive, dt, TUNING, mods)    // 3.3 / 3.4（空中は 11.2 の空中モード）
 4. tracker.update(car.x, car.z)                   // s, d, ψ, sU（2.5）
 5. air.update(sU_prev, sU, frame, car, dt)        // 踏切・放物線・着地（11.2）→ boost.apply('land') 等
 6. collideWalls(car, frame, track, TUNING, wallHit, air)       // 2.9。危険区間の側・高欄越え中は無効、突破判定（11.3）
 7. courseOut.check(frame, air, wallHit)           // 11.3 → 成立で run.outcome = 'courseOut'、以降 9〜14 を省略
 8. traffic.step(t + dt, dt)                       // 押され量の積分（4.3）。暴走族を含む（11.4）
 9. collideTraffic(car, traffic.nearby(sU), TUNING, hits, air)  // 4.5（空中で車高より上なら判定しない、11.2）
10. damage.update(hits, cars, dt)                  // 11.1 → HP 0 で run.outcome = 'crash'、以降 11〜16 を省略
11. tracker.update(car.x, car.z)                   // 押し出し後に再射影
12. miniTurbo.update(car, dt, wallHit.scraping)    // 解放→ boost.apply(MT[level]) と addSpeed（3.6）。空中はチャージ停止
13. nearMiss.update(player, traffic, hits)         // → boost.nearMiss / miniTurbo.addCharge（4.4、暴走族は 11.4）
14. wallPin.update(frame, wallHit, air, dt)        // ウォール・ニアピン（11.5）
15. gates.update(sU_prev, sU, d, air.h)            // → boost.apply(GATE)（5.1）。空中は不発
16. boost.update(dt)
17. t += dt; run.elapsed = t; timing.update(sU_prev, sU, t_prev, t)   // CP・ゴール（5.2）。outcome 確定ステップでは計測しない
18. wrongWay / stats 更新、ghostRecorder.step（4 ステップごと = 30 Hz）
```
- 2〜16 のイベントは EventBus へ即時発行（購読側は軽量処理のみ。重い処理は次の `update` で行う）。
- `run.outcome` が `'crash'` / `'courseOut'` になったステップで `run.endTime = t`（そのステップの dt は加算しない）とし、PlayingState は同フレームの終わりに `WRECKED` へ遷移する。`WRECKED` 中の固定ステップは 11.1（クラッシュ後の滑走）／11.3（落下は見た目のみ）に従う。

### 1.5 イベント（`core/EventBus.ts`）

| イベント | ペイロード | 主な購読者 |
|---|---|---|
| `countdown` | `n: 3\|2\|1\|0`（0 = GO） | HUD, Audio |
| `driftStart` | `dir: -1\|1` | Audio, FX（ホップ） |
| `driftLevel` | `level: 1\|2\|3` | HUD, Audio, FX（バースト） |
| `driftEnd` | `reason: 'release'\|'cancel', level` | Audio, FX |
| `boost` | `source: 'mt1'\|'mt2'\|'mt3'\|'gate'\|'nearMiss'\|'land'\|'pin'\|'razor'\|'boso', dv` | Camera(FOV), FX(アフターファイア/スピードライン), Audio, HUD |
| `nearMiss` | `tier: 'near'\|'close'\|'boso', combo, side: -1\|1, carId` | HUD, Audio |
| `damage`（v1.1） | `hp, amount: 1\|2, cause: 'sedan'\|'van'\|'truck'\|'bosozoku', x, y, z` | HUD, FX(煙・火花), Camera, Audio |
| `crash`（v1.1） | `cause, side` | TimeFx, HUD, FX, Camera, Audio |
| `courseOut`（v1.1） | `kind: 'edge'\|'jump'\|'breach', side: -1\|1` | TimeFx, HUD, FX(落下), Camera, Audio |
| `takeoff` / `land`（v1.1） | `vy` / `sev, clean: boolean` | Camera, FX, Audio, HUD |
| `wallPin`（v1.1） | `phase: 'start'\|'award'\|'fail', tier?: 'near'\|'razor', side, inOut?: 'in'\|'out', len?` | HUD, Audio |
| `bosozoku`（v1.1） | `phase: 'spawn'\|'spotted', pattern: 'snake'\|'trio'` | HUD, Audio |
| `contact` | `kind: 'traffic'\|'wall', sev, x, y, z, carId?` | Camera(シェイク), FX(火花), Audio |
| `scrape` | `on: boolean, side` | Audio, FX |
| `checkpoint` | `index, time, delta: number\|null` | HUD, Audio |
| `goal` | `time, delta, newRecord, dnf` | HUD, Audio, TimeFx |
| `wrongWay` | `on: boolean` | HUD, Audio |
| `retry` | - | 全員 |

（表中の `\|` は Markdown のエスケープ。型としては `|`）

---

## 2. 高速道路コース（トラック）

### 2.1 コース定義データ（`src/courses/CourseTypes.ts`）
```ts
type PathSeg =
  | { kind: 'straight'; length: number; rise?: number }                 // m, 標高変化 m
  | { kind: 'arc'; radius: number; angle: number; rise?: number };      // angle: deg, +=右カーブ

interface ExtraLaneDef {            // 合流部の加速車線（路肩の外に 1 車線分広がる）
  side: 'left' | 'right';
  sStart: number;                   // ここで全幅（入口側はステップ状に広がってよい）
  sTaper: number;                   // ここから幅を絞り始める
  sEnd: number;                     // 幅 0（sEnd - sTaper ≥ 45 m、2.8 の勾配ルール）
}

interface GateDef { s: number; lane: number; lanes?: 1 | 2 }   // lanes=2 は lane と lane+1 を覆う

interface JumpDef {                 // ジャンプ台（11.2）。斜路は全幅を覆う
  s: number;                        // 踏切（リップ）位置
  rampLength?: number;              // 斜路長（既定 JUMP_RAMP_LENGTH）
  lipHeight?: number;               // リップ高さ m（既定 JUMP_LIP_HEIGHT）
  angle?: number;                   // 発射角 deg（既定 JUMP_ANGLE）
  drop?: number;                    // 段差: 着地側デッキの下がり量 m（既定 0、≤ JUMP_DROP_MAX）
  fence?: boolean;                  // true = 高欄付き（空中でも壁判定あり＝飛び出さない）。既定 false
}
interface HazardDef { sStart: number; sEnd: number; side: 'left' | 'right' }   // ガードレール欠損の危険区間（11.3）
interface BosozokuDef { sRange: [number, number] }                             // 暴走族と出会う s の範囲（11.4）

interface CourseDef {
  id: string; version: number;      // version を上げると PB・ゴーストは無効化（5.6）
  name: string; subtitle: string; difficulty: 1 | 2 | 3;
  type: 'sprint' | 'lap';
  origin: { x: number; y: number; z: number; heading: number };  // パス始点（タートル初期姿勢）
  path: PathSeg[];
  lanes: 3 | 4;
  extraLanes?: ExtraLaneDef[];
  startS: number; startLane: number;
  goalS?: number;                   // sprint のみ（lap はゴール = 1 周 = L）
  checkpoints: number[];            // s 昇順、ゴールを含まない（2〜3 個）
  gates: GateDef[];
  jumps?: JumpDef[];                // v1.1
  hazards?: HazardDef[];            // v1.1
  bosozoku?: BosozokuDef | null;    // v1.1。省略/null のコースでは自然出現しない
  traffic: TrafficDef;              // 4.2
  timeLimit: number;                // DNF 判定（初期 90 s）
  medals: { gold: number; silver: number; bronze: number };   // s（暫定。TASKS 4-12 で確定）
  scenery: SceneryDef;              // 8.5
}
```

### 2.2 パス → 制御点（タートル法、`physics/track/PathBuilder.ts`）
- 初期姿勢 `P=(x,z)`, `ψ`, `y` から各セグメントを順に積分し、**CONTROL_SPACING = 20 m** ごとに制御点 `(x, y, z)` を出力する（各セグメントを `n = max(1, round(len/20))` 等分、始点を最初に1回だけ出力）。
- 直線: `P' = P + forward(ψ)·len`。
- 円弧（半径 R、角度 a rad、右なら sgn=+1・左なら −1）:
  `P' = P + R·( forward(ψ)·sin a + sgn·right(ψ)·(1 − cos a) )`、`ψ' = ψ − sgn·a`。
- 標高: セグメント内の局所進行率 `u∈[0,1]` で `y = y0 + rise·smoothstep(u)`。
- 戻り値: 制御点列、**各制御点の正確な接線**（`tangents.dirs`: XZ 単位ベクトル `(sin ψ, ·, cos ψ)`、y 成分は `dy/ds = rise·6u(1−u)/len`）と**各スパンの接線の大きさ**（`tangents.spans`: 直線 `len/n`、円弧 `4R·tan(φ/4)`（φ = スパンの中心角）＝円を再現する Hermite の値）、各セグメント境界の「タートル s」（デバッグ・データ作成用）、終端姿勢。v1.2
- `type: 'lap'` の場合は終端が始点に一致すること（位置誤差 < 0.01 m、累積ヨー ±360°）をビルダーで検証し、重複する最終点を除いて **closed** スプラインにする。
- タートル s とスプライン弧長の差は制御点密度から 0.1% 未満。**データ中の s 値（CP・ゲート・合流・ゴール）はスプライン弧長として扱う**（±2 m の誤差はゲームプレイ上問題ない）。

### 2.3 Catmull-Rom（`physics/track/CatmullRom.ts`）
- **Three.js `CatmullRomCurve3`（curveType `'centripetal'`）と同一の式**を純粋 TS で実装する（テストで一致を検証）。
  - 区間 `P1→P2` に対し `dt0 = |P1−P0|^0.5, dt1 = |P2−P1|^0.5, dt2 = |P3−P2|^0.5`（`dt1 < 1e-4` なら 1.0、`dt0/dt2` は `dt1` で代替）。
  - 接線 `T1 = ((P1−P0)/dt0 − (P2−P0)/(dt0+dt1) + (P2−P1)/dt1)·dt1`、`T2 = ((P2−P1)/dt1 − (P3−P1)/(dt1+dt2) + (P3−P2)/dt2)·dt1`。
  - 3次 Hermite: `C(u) = (2u³−3u²+1)P1 + (u³−2u²+u)T1 + (−2u³+3u²)P2 + (u³−u²)T2`、`u∈[0,1]`。
  - 端点: open は `P_{-1} = 2P0 − P1`、`P_n = 2P_{n−1} − P_{n−2}` で外挿。closed は巡回インデックス。
- x, y, z を同じ式で補間する（y は標高）。
- **v1.2: タートル接線モード（コースは常にこちら）**: `new CatmullRom(points, closed, tangents)` に 2.2 の接線を渡すと、各区間を `C(u) = h00·P1 + h10·T1 + h01·P2 + h11·T2` の 3 次 Hermite とし、`T1 = dirs[i]·spans[i]`、`T2 = dirs[i+1]·spans[i]` とする（制御点は同じ、接線だけ正確）。近傍点から接線を推定する centripetal 式は arc と straight の境目で曲率が約 1.5 倍にオーバーシュートする（R60 のヘアピンが局所 R40 になり 2.8-1 に抵触する）ため。正確な接線ならスプラインの曲率はデータ半径に一致する（誤差 0.25% 未満）。接線なしの centripetal 式は Three.js 一致のテスト用に残す。

### 2.4 弧長テーブル（`physics/track/Track.ts`）
1. 各区間を `SPLINE_SUBDIV = 32` 分割して XZ 平面の弦長を累積 → 全長 `L`（**弧長は水平距離**。最大勾配 8% での誤差 0.3% は無視）。
2. `N = round(L / SAMPLE_DS)`（`SAMPLE_DS = 1.0`）、`ds = L / N`。`s_k = k·ds` ごとに累積表を二分探索して `(区間, u)` を求め、**スプラインを正確に評価**してサンプル点を作る（open: N+1 点、closed: N 点＋巡回）。
3. サンプルごとに Struct-of-Arrays（`Float64Array`）で保持:
   - `x, y, z`
   - `psi`: `atan2(x_{k+1}−x_{k−1}, z_{k+1}−z_{k−1})`（端は片側差分）
   - `kappa`: `wrapPi(psi_{k+1} − psi_{k−1}) / (2·ds)`
   - `grade`: `(y_{k+1} − y_{k−1}) / (2·ds)`
   - `bank`（右下がり正, rad）: `clamp(−kappaSmooth·BANK_GAIN, −BANK_MAX, BANK_MAX)`、`kappaSmooth` は 9 タップ移動平均
4. 参照 `sampleAt(s, out)`: `i = floor(s/ds)`、`f = frac` で線形補間（`psi` は `lerpAngle`）。closed は `s` を `[0, L)` に巡回、open は `[0, L]` にクランプ。
5. 3D 位置 `toWorld(s, d)`: `C(s) + n(s)·d`、`y = y_c(s) − d·sin(bank(s))`（右カーブで内側＝右が下がる）。

| パラメータ（`config/track.ts`） | 値 | 説明 |
|---|---|---|
| `LANE_WIDTH` | 3.6 m | |
| `SHOULDER_WIDTH` | 1.4 m | 最外車線の外縁〜ガードレール（左右とも） |
| `CONTROL_SPACING` | 20 m | 2.2 |
| `SPLINE_SUBDIV` | 32 | |
| `SAMPLE_DS` | 1.0 m | |
| `BANK_GAIN` | 7.0 rad·m（≒ 400 deg·m） | R=100 で 4° |
| `BANK_MAX` | 6° | |
| `PROJECT_BACK` / `PROJECT_FWD` | 15 m / 40 m | 射影の探索窓 |
| `MIN_RADIUS` | 50 m | 2.8（v1.1 で 60→50。ヘアピンはデータ上 R55 以上とし、スプライン化の曲率ピークに 10% の余裕を残す） |
| `HAIRPIN_MAX_RADIUS` / `HAIRPIN_MIN_ANGLE` | 75 m / 150° | 同方向 arc の連続（間に直線なし）で最小 R ≤ 75 m・合計 ≥ 150° を「ヘアピン」とみなす（2.8-9, 11.5） |
| `HAIRPIN_MIN_DATA_RADIUS` | 55 m | ヘアピンのデータ上の最小 R（2.8-9） |
| `HAIRPIN_LEAD` / `HAIRPIN_LEAD_MIN_RADIUS` | 100 m / 150 m | ヘアピン手前の見通し区間（2.8-9） |
| `SEPARATION_ARC` / `SEPARATION_DIST` | 550 m / 100 m | 2.8-5a |
| `CROSS_MIN_ARC` / `CROSS_CLEARANCE` | 100 m / 10 m | 2.8-5b（これより弧長が近い部分は同じデッキ扱い）／ 立体交差の路面間クリアランス（中心線の y 差） |
| `CROSS_LATERAL_MARGIN` / `CROSS_GANTRY_CLEAR` | 3 m / 30 m | フットプリント半幅 = 壁線 + 3 m ／ 2.8-5c |
| `MAX_GRADE` | 0.08 | 2.8 |
| `MAX_EDGE_SLOPE` | 0.08 | 壁が内側へ寄る勾配上限（2.8） |
| `DECK_DS` | 2.0 m | デッキメッシュのリング間隔（8.5） |
| `CHUNK_LENGTH` | 200 m | 描画チャンク |

### 2.5 射影 (x, z) → (s, d) と進行度（`TrackTracker`）
- 入力: 車の `(x, z)` と前回の `s_hint`。`[s_hint − PROJECT_BACK, s_hint + PROJECT_FWD]` のサンプル区間（closed は巡回、open はクランプ）について、点から線分 `P_k→P_{k+1}` への最近点を求め、距離最小の `(k, f)` を採用。
- `s = (k + f)·ds`、`d = (P − C(s))·n(s)`、`ψ = psi(s)`、`ψ_rel = wrapPi(θ − ψ)`。
- 窓探索なので、コースが XZ 上で自分に近づく・**立体交差で真上／真下を通る**箇所があっても取り違えない（交差する 2 部分は弧長で 100 m 以上離れている＝2.8-5b。物理は 2D のまま、別デッキは見ない）。1 ステップの移動は最大 75/120 ≈ 0.63 m ≪ 窓。
- アンラップ進行度: `sU += deltaS(s_new, s_old)`（closed: `wrapPi` と同様に `(−L/2, L/2]` へ折り返した差、open: 単純差）。
- `reset(s0)`: `s = sU = s0`。

### 2.6 車線・路幅・合流（`Track.wallLeft(s) / wallRight(s)`）
- 基本半幅 `H = N·LANE_WIDTH/2 + SHOULDER_WIDTH`（3車線 6.8 m、4車線 8.6 m）。
- 追加車線の幅率 `e(s)`（0〜1、区分線形）: `s < sStart`→0、`sStart ≤ s < sTaper`→1、`sTaper ≤ s < sEnd`→`(sEnd − s)/(sEnd − sTaper)`、`s ≥ sEnd`→0。
- `wallRight(s) = H + LANE_WIDTH·e_right(s)`、`wallLeft(s) = −(H + LANE_WIDTH·e_left(s))`。
- 入口側（sStart）は外へ一段広がるだけなので、前進中の車が段差に当たることはない。出口側は必ずテーパー（内側へ寄る変化は 2.8 の勾配上限内）。
- 合流部の見た目: 外側から斜めに入ってくるランプ道路（装飾、衝突なし）を sStart の手前に描く（8.5）。一般車の合流は Phase 4 任意（4.2）。

### 2.7 標高・勾配・バンク（見た目のみ）
- 車・一般車・ゴーストの描画 y = `toWorld(s, d).y`、ピッチ = `−atan(grade)`、ロールにバンクを加算。
- カメラは y を追従し、カメラ位置の真下の路面高さ + 1.2 m を下限にクランプ（クレストでの路面めり込み防止）。
- デッキ下端から地面（y=0）までは橋脚（8.5）。デッキ高さは 11〜27 m（コースデータ）。

### 2.8 コース妥当性ルール（`tests/courses.test.ts` で全コース検証）
1. 最小曲率半径 `min(1/abs(kappa)) ≥ MIN_RADIUS (50 m)`（射影の一意性 `R > 最大abs(d) ≈ 12.2 m` を十分に満たす。180° ヘアピンでも往路と復路は 2R ≥ 110 m 離れ、射影窓 15/40 m より十分広い）。
2. 最大勾配 `abs(grade) ≤ MAX_GRADE (0.08)`（smoothstep のピークは平均の 1.5 倍になる点に注意）。
3. 壁の内側への寄り: `abs(d wall / ds) ≤ MAX_EDGE_SLOPE`（外側への段差は可）。
4. lap: 閉合誤差 < 0.01 m・累積ヨー ±360°。sprint: `goalS + 200 ≤ L`（ゴール後の減速区間）。
5. 離れた部分同士の関係（v1.2 で 3 項に分割。`gameplay/CourseRules.ts: validateCourse`、フットプリント・別デッキ探索は `physics/track/Stacking.ts`）:
   - **5a 分離**: 弧長差 `SEPARATION_ARC (550 m)` 以上の 2 点は、水平距離 ≥ `SEPARATION_DIST (100 m)` か、y 差 ≥ `CROSS_CLEARANCE (10 m)`（立体交差）のどちらか（自己交差・射影取り違え防止、ビル配置スペース確保）。
   - **5b 立体交差**: 弧長差 `CROSS_MIN_ARC (100 m)` 以上の 2 点で、平面上のデッキのフットプリント（中心線 ± `max(wallRight, −wallLeft) + CROSS_LATERAL_MARGIN (3 m)`）が重なるなら、中心線の y 差 ≥ `CROSS_CLEARANCE (10 m)`（デッキ厚 1.4 m＋車高＋余裕）。
   - **5c ガントリー**: START / CP / GOAL の頭上ゲートの平面位置から `CROSS_GANTRY_CLEAR (30 m)` ＋相手のフットプリント半幅以内に、より高い別デッキ（弧長差 100 m 以上）が来ない（ゲートが上のデッキを突き抜けない・見えなくならない）。
   - 描画側の対応（8.5）: 上のデッキの橋脚は下のデッキ上に立てない（その径間を延ばす）、下のデッキの街灯は上のデッキの下に置かない、地上の側道はチャンクごとの `polygonOffset` で z-fighting を防ぐ。
6. `checkpoints` は昇順で `startS < cp < goal`、ゲートの `lane` は有効車線、`s` はコース範囲内。
7. **ジャンプ**（v1.1）: `[s − rampLength − 20, s + JUMP_CLEAR_AFTER (110 m)]` が直線（`abs(kappa) ≤ 1/1000`）。この範囲に extraLanes・危険区間・スタート（`startS ± 50`）が重ならない。ゲートは踏切の `JUMP_GATE_LEAD (40 m)` 以上手前、または着地域の後（`s + JUMP_CLEAR_AFTER` 以降）。`drop ≤ JUMP_DROP_MAX`、lap コースでは `drop = 0`。
8. **危険区間**（v1.1）: 長さ 40〜120 m、1 コース 2 か所まで。`[sStart − 50, sEnd]` の曲率半径 ≥ 80 m。`[sStart, sEnd]` がカーブ中なら `side` は **アウト側**（右カーブ κ<0 なら `'left'`）。extraLanes・ジャンプ・ゲート・`startS`／`goalS` ±50 m と重ならない。直前のヘアピン終端から 100 m 以上離す。
9. **ヘアピン**（v1.1、v1.2 で連続 arc 対応）: **同方向の arc の連続（間に直線・逆向き arc を挟まない）を 1 つのカーブ**とみなし、その最小 R ≤ `HAIRPIN_MAX_RADIUS` かつ合計角 `abs ≥ HAIRPIN_MIN_ANGLE` ならヘアピン（`findHairpins`。例: スカイラインの 360° ループ = R65→70→80→85 の右 90°×4）。ヘアピンは最小 R ≥ `HAIRPIN_MIN_DATA_RADIUS (55 m)`、直前 `HAIRPIN_LEAD (100 m)` の PathSeg が直線または R ≥ 150 の緩いカーブ（減速区間が見通せる。lap は末尾から巡回して数える）。

### 2.9 ガードレール判定と応答（`physics/WallCollision.ts`）
```
e_d   = (CAR_LENGTH/2)·abs(sin ψ_rel) + (CAR_WIDTH/2)·abs(cos ψ_rel)   // 車体の d 方向半幅（ドリフト角を反映）
dMax  = wallRight(s) − e_d ;  dMin = wallLeft(s) + e_d
右壁: d > dMax なら pen = d − dMax, nOut = n(s)        // 外向き法線
左壁: d < dMin なら pen = dMin − d, nOut = −n(s)
位置: (x, z) −= nOut·pen
vn = v·nOut（外向き成分）。vn > 0 のとき:
  impact = vn
  sev    = clamp01(impact / WALL_FULL_IMPACT)
  v     −= nOut·vn·(1 + WALL_RESTITUTION)               // 法線成分を反射
  vt     = v·t(s);  v −= t(s)·vt·WALL_FRICTION·sev        // 接線成分を擦り減速
  θ     += wrapPi(ψ_wall − θ)·WALL_ALIGN·sev              // 壁に沿う向きへ寄せる（ψ_wall は ψ または ψ+π の近い方）
  yawRate *= (1 − sev)
  impact > CONTACT_SPEED なら contact(kind:'wall', sev) を発行
  sev ≥ WALL_DRIFT_CANCEL_SEV ならドリフトを cancel（ミニターボ消失）
pen > 0 かつ speed > WALL_SCRAPE_MIN_SPEED の間は scraping = true（火花・擦過音、チャージ速度 ×0.5）
```
- 目安: 50 m/s・10°で擦ると `vn ≈ 8.7, sev ≈ 0.72` → 速度 約 −16%（42 m/s）、向きは壁と平行へ 43% 寄る。**完全停止しない**。
- 端部（sprint のみ）: `s < 1` または `s > L − 1` は接線方向の壁として同じ式で押し戻す。
- **v1.1 追加**（詳細は 11.3）: (1) 危険区間（`HazardDef`）の側は壁を判定しない（`Track.hasWall(s, side)`）。(2) 空中で高欄を越える高さにいる間は左右とも判定しない（11.2）。(3) 反射の前に **突破判定**: 地上で `impact ≥ WALL_BREACH_IMPACT` かつ `speed ≥ WALL_BREACH_MIN_SPEED` なら `out.breach = true` として反射・押し戻しを行わない（→ コースアウト）。`WallHit` に `breach: boolean` と `gap: number`（11.5 用、壁までの余白）を追加。

| パラメータ（`config/tuning.ts`） | 値 |
|---|---|
| `WALL_RESTITUTION` | 0.3 |
| `WALL_FRICTION` | 0.2 |
| `WALL_ALIGN` | 0.6 |
| `WALL_FULL_IMPACT` | 12 m/s |
| `WALL_DRIFT_CANCEL_SEV` | 0.5 |
| `WALL_SCRAPE_MIN_SPEED` | 5 m/s |
| `WALL_BREACH_IMPACT` / `WALL_BREACH_MIN_SPEED`（v1.1） | 30 m/s / 48 m/s |
| `WALL_BREACH_ENABLED`（v1.1） | true（lil-gui「コースアウト無効」で false） |

### 2.10 逆走判定
- `v_track = v·t(s)` が `−2 m/s` 未満の状態が 1.0 s 続いたら `wrongWay(on)`、`+2 m/s` を超えたら `wrongWay(off)`。タイマーは止めない。

---

## 3. 車両物理・ドリフト・ミニターボ

### 3.1 入力マッピング

| 操作 | キーボード | ゲームパッド（P4 任意） |
|---|---|---|
| アクセル | W / ↑ | RT |
| ブレーキ / 後退 | S / ↓ | LT |
| ステア | A D / ← → | 左スティック |
| ドリフト（長押し） | **Space / Shift** | RB / A |
| リトライ | R | Y |
| 次のコース / 決定 | Enter | A |
| ゴースト表示切替 | G | - |
| ポーズ（P4） | Esc | Start |
- アナログ化（ランプ時間・ステア戻り速度）は旧 `INPUT_RATES` を流用。`DriveInput = { throttle, brake, steer, drift: boolean }`。
- タッチ操作は 3.8。キーボードとタッチは OR で合成される（両方同時に使える）。

### 3.2 パラメータ（`config/tuning.ts`）

| キー | 値 | 区分 | 説明 |
|---|---|---|---|
| `CAR_LENGTH` / `CAR_WIDTH` / `WHEELBASE` | 4.2 / 1.8 / 2.6 m | 流用 | |
| `MAX_SPEED_FWD` | 52 m/s | 変更（28→） | 基本上限 vBase（定常 ≈ 50 m/s = 180 km/h） |
| `MAX_SPEED_ABS` | 75 m/s | 新規 | 絶対上限（270 km/h） |
| `MAX_SPEED_REV` / `REVERSE_ACCEL` / `REVERSE_ENGAGE_DELAY` / `REVERSE_MAX_SLIDE` | 7 / 7 / 0.25 / 0.5 | 流用 | 壁際で止まった時の脱出用 |
| `ENGINE_ACCEL` | 20 m/s² | 変更（14→） | |
| `BRAKE_DECEL_HIGH` / `BRAKE_DECEL_LOW` / `BRAKE_ASSIST_SPEED` | 24 / 9 / 4 | HIGH のみ変更 | |
| `ROLL_DRAG` | 0.4 m/s² | 変更 | |
| `AIR_DRAG` | 0.0004 1/m | 変更 | 50 m/s で 1.0 m/s² |
| `OVERSPEED_DECEL` | 6 m/s² | 新規 | 上限超過時の減速（アクセル有無に関係なく） |
| `LOW_SPEED_FRICTION` | 3.0 | 流用 | |
| `STEER_MAX_LOW` / `STEER_MAX_HIGH` | 32° / 6° | HIGH 変更 | |
| `GRIP_LAT_ACCEL` | 16 m/s² | 新規 | グリップ旋回の横G上限 |
| `YAW_RESPONSE_GRIP` | 10 1/s | 流用 | |
| `LAT_GRIP` / `LAT_GRIP_LOWSPEED` | 12 / 20 1/s | 流用 | |
| `LAT_DRIFT_EXIT` | 2.5 1/s | 新規（6→2.5） | ドリフト直後の横速度減衰（旧 `LAT_DRIFT` 置換）。`ease(gripBlend)` で `LAT_GRIP` へ |
| `GRIP_RECOVERY_TIME` | 0.5 s | 変更（0.35→0.25→0.5） | 復帰フェーズの長さ（横の慣性が残る時間） |
| `DRIFT_EXIT_ALIGN` | 7 1/s | 新規 | 復帰中、車体向きを速度ベクトルへ寄せる速さ（×`1 − ease`） |
| `DRIFT_EXIT_STEER_SCALE` | 0.35 | 新規 | 復帰直後のヨー目標倍率（`ease` で 1 へ） |
| `DRIFT_EXIT_THRUST_HEADING` | 0.3 | 新規 | 復帰直後の駆動力・ブースト加算のうち鼻先方向の割合（残りは速度方向。`ease` で 1 へ） |
| `MAX_SLIP` | 50° | 変更 | グリップ時の安全クランプ |
| `DRIFT_MIN_SPEED` | 15 m/s | 新規 | ドリフト開始に必要な速度 |
| `DRIFT_EXIT_SPEED` | 11 m/s | 変更（3→） | これ未満で自動キャンセル |
| `DRIFT_INPUT_BUFFER` | 0.12 s | 新規 | ボタン押下後、ステアを受け付ける猶予 |
| `DRIFT_STEER_DEADZONE` | 0.2 | 新規 | 方向確定に必要な `abs(steer)` |
| `DRIFT_ALAT_WIDE` / `DRIFT_ALAT_TIGHT` | 8 / 26 m/s² | 新規 | ドリフト中の横G（外ステア / 内ステア） |
| `DRIFT_SLIP_WIDE` / `DRIFT_SLIP_TIGHT` | 14° / 34° | 新規 | ドリフト角の目標 |
| `DRIFT_YAW_RESPONSE` | 9 1/s | 新規 | 車体向きの追従 |
| `DRIFT_THRUST_SCALE` | 0.9 | 新規 | ドリフト中の駆動力倍率 |
| `DRIFT_DRAG` | 1.5 m/s² | 新規 | ドリフト中の追加減速 |
| `WALL_*` | 2.9 | 新規 | |
| `TRAFFIC_*` | 4.7 | 新規 | |
| `CONTACT_SPEED` | 1.5 m/s | 流用 | 接触としてカウントする最小衝突速度 |

**削除**: `LAT_DRIFT` `LAT_HANDBRAKE` `HANDBRAKE_*`（7個） `SLIDE_DECEL` `SLIDE_BRAKE_DECEL` `DRIFT_STEER_GAIN` `DRIFT_ALIGN` `DRIFT_ENTER_SLIP` `DRIFT_ENTER_SPEED` `DRIFT_HANDBRAKE_SPEED` `DRIFT_EXIT_SLIP` `DRIFT_EXIT_TIME` `DRIFT_MOMENTUM_TRANSFER` `MAX_SLIP_HANDBRAKE` `YAW_RESPONSE_DRIFT` `COLLISION_RESTITUTION` `COLLISION_FRICTION`。

### 3.3 グリップ走行（`stepCar`、非ドリフト時）
旧 `stepCar` の構造（前後/横速度へ分解 → 前後 → ヨー → 新しい向きで再分解 → 横減衰 → 積分）を維持し、以下を変更する。
```
vCap = MAX_SPEED_FWD·(1 + mods.capBonus)                     // mods は Boost（3.7）由来（env 込み）
ease(g) = smoothstep(clamp01(g)) = g²(3 − 2g);  e = ease(gripBlend)（ステップ開始時の値）
thrustHeadingShare = gripBlend ≥ 1 ? 1 : lerp(DRIFT_EXIT_THRUST_HEADING, 1, e)
前後:
  throttle > 0 かつ vF ≥ −0.5 かつ vF < vCap:  vF += ENGINE_ACCEL·(1 − (vF/vCap)²)·throttle·dt
  mods.boostAccel > 0 かつ brake < 0.5:        vF += mods.boostAccel·(1 − clamp01(vF/vCap)²)·dt   // アクセル不要
  復帰中（gripBlend < 1）かつ vF > 0: 上 2 行の増分 gain のうち w = thrustHeadingShare の分だけ鼻先方向、
    残り (1 − w)·gain は速度ベクトル方向に加える（ミニターボ直後にイン側へ押し込まない）
  ブレーキ・後退: 旧ロジック流用（サイドブレーキ分岐は削除）
  vF = approachZero(vF, (ROLL_DRAG + AIR_DRAG·vF²)·dt)
  vF > vCap なら vF = max(vCap, vF − OVERSPEED_DECEL·dt)
  vF = min(vF, MAX_SPEED_ABS)
ヨー:
  δ   = steer·steerMaxRad(vF)                                  // 旧式流用（LOW→HIGH を速度で補間）
  ωT  = −vF·tan δ / WHEELBASE
  ωT  = clamp(ωT, −GRIP_LAT_ACCEL/max(abs(vF),1), +GRIP_LAT_ACCEL/max(abs(vF),1))   // 横G上限
  復帰中: ωT ×= lerp(DRIFT_EXIT_STEER_SCALE, 1, e)            // 内ステアを握ったままでも鼻先が急に切れ込まない
  yawRate += (ωT − yawRate)·(1 − exp(−YAW_RESPONSE_GRIP·dt))
  低速の運動学的キャップ（旧式）を維持
  θ += yawRate·dt
  復帰中かつ speed > 1 かつ abs(β) < 90°（β = wrapPi(atan2(vx, vz) − θ)）:
    θ += β·(1 − exp(−DRIFT_EXIT_ALIGN·(1 − e)·dt))            // 鼻先を進行方向へ寄せる（スリップを両側から閉じる）
横:
  gripBlend = min(1, gripBlend + dt/GRIP_RECOVERY_TIME)
  μ   = lerp(LAT_DRIFT_EXIT, grip(speed), ease(gripBlend))
  vL2 = vL·exp(−μ·dt)
  gripBlend < 1（ドリフト直後の復帰中）: vF = sign(vF)·sqrt(max(0, vF² + vL² − vL2²))   // 速さを保存して向きだけ揃える
  ドリフト外の slip を MAX_SLIP でクランプ（速さ保存、旧式流用）
```

### 3.4 ドリフト（ボタン式・横G指定型）
**開始**
```
pressed = drift && !driftHeld;  driftHeld = drift
pressAge += dt;  pressed なら driftArm = DRIFT_INPUT_BUFFER, pressAge = 0
!drifting かつ driftArm > 0:
  driftArm −= dt
  drift && speed ≥ DRIFT_MIN_SPEED && vF > 0 && abs(steer) ≥ DRIFT_STEER_DEADZONE なら
     drifting = true; driftDir = sign(steer); driftTime = 0; driftArm = 0   // driftStart
```
- ステアなしで押した場合は「ホップのみ」（見た目のホップだけ起き、ドリフトしない）。方向はドリフト終了まで固定（切り返しは一度離して押し直す）。

**維持（毎ステップ）** — 速度ベクトルの向き φ を「横G」で回し、車体向き θ は φ に目標ドリフト角を足した値へ追従させる。これにより **アウトへの膨らみ量がステアだけで決まり、インを確実に攻められる**。
```
v  = speed;  φ = atan2(vx, vz)                      // 進行方向
k  = clamp01((steer·driftDir + 1) / 2)              // 0=外ステア(ワイド) 0.5=ニュートラル 1=内ステア(タイト)
aLat = lerp(DRIFT_ALAT_WIDE, DRIFT_ALAT_TIGHT, k)
前後（進行方向に沿って）:
  v < vCap なら v += ENGINE_ACCEL·DRIFT_THRUST_SCALE·(1 − (v/vCap)²)·throttle·dt
  v += mods.boostAccel·(1 − clamp01(v/vCap)²)·dt
  v −= (ROLL_DRAG + AIR_DRAG·v² + DRIFT_DRAG)·dt + brakeDecel(v)·brake·dt
  v > vCap なら v = max(vCap, v − OVERSPEED_DECEL·dt)
φ += −driftDir·aLat / max(v, DRIFT_MIN_SPEED)·dt    // 右(dir=+1)で φ 減少
βT = −driftDir·lerp(DRIFT_SLIP_WIDE, DRIFT_SLIP_TIGHT, k)·DEG   // 右ドリフトで β<0（鼻先がイン側）
Δθ = wrapPi(φ + βT − θ)·(1 − exp(−DRIFT_YAW_RESPONSE·dt))
θ += Δθ;  yawRate = Δθ/dt
(vx, vz) = v·(sin φ, cos φ);  slip = atan2(vL, vF)（新しい θ で再計算）;  driftTime += dt
```
- 規約確認: `θ = φ + β`。右ドリフトで `β < 0` → 鼻先が進行方向より右（イン側）。
- 定常ドリフト角: θ は回転する目標 `φ + βT` を一次遅れで追うため、`ω/DRIFT_YAW_RESPONSE`（`ω = aLat/v`）だけ目標より浅い角度で落ち着く（先読み補正は入れない）。50 m/s 付近で 外 ≈ 13.0° / 中立 ≈ 21.8° / 内 ≈ 30.7°（目標 14 / 24 / 34°）。

**終了**

| 条件 | 理由 | ミニターボ |
|---|---|---|
| ドリフトボタンを離した | `release` | 段階 ≥1 なら発動 |
| `speed < DRIFT_EXIT_SPEED` | `cancel` | 消失 |
| 壁 `sev ≥ WALL_DRIFT_CANCEL_SEV` / 一般車 `sev ≥ TRAFFIC_DRIFT_CANCEL_SEV` | `cancel` | 消失 |
- 終了ステップで `drifting=false, gripBlend=0, driftEnd=reason`（次ステップ開始時に `'none'` に戻す）。`endDrift` は drifting 中のみ有効（同ステップで release 済みなら衝突による cancel は無視）。以降 3.3 の復帰処理で速さを保ったまま向きが揃う。復帰フェーズ（`GRIP_RECOVERY_TIME`）では横グリップを smoothstep でゆっくり戻し、鼻先を速度ベクトル側へ振り戻し（`DRIFT_EXIT_ALIGN`）、ステア応答と駆動方向もなめらかに戻すため、解除直後は横の慣性を残して外へ少し流れながら出口ラインへ収束する（イン側の壁へ吸い込まれない）。目安: 40 m/s・タイトドリフトをニュートラルで解除すると、進行方向のイン側への折れは約 13°（旧 34°）、0.4 s 後のイン側へのずれは約 3 m（旧 7 m）。

### 3.5 旋回半径と速度の目安（テストの期待値にも使う）

| 速度 | グリップ（16 m/s²） | ドリフト ワイド（8） | ニュートラル（17） | タイト（26） |
|---|---|---|---|---|
| 30 m/s（108 km/h） | 56 m | 113 m | 53 m | 35 m |
| 40 m/s（144 km/h） | 100 m | 200 m | 94 m | 62 m |
| 50 m/s（180 km/h） | 156 m | 313 m | 147 m | 96 m |
| 60 m/s（216 km/h） | 225 m | 450 m | 212 m | 138 m |
- 定常最高速: アクセル全開 ≈ 50.1 m/s、ドリフト中 ≈ 47.8 m/s、ミニターボ Lv3 中 ≈ 61 m/s、ゲート中 ≈ 64 m/s。
- 0→45 m/s ≈ 3.8 s。R=100 m 以下のカーブは全開グリップでは曲がれず、ドリフト（タイト）か減速が必要 → ドリフトを使う理由。

### 3.6 ミニターボ・チャージ（`gameplay/MiniTurbo.ts`）
```
毎ステップ（drifting 中）:
  a   = clamp01((abs(slipDeg) − CHARGE_ANGLE_FROM) / (CHARGE_ANGLE_TO − CHARGE_ANGLE_FROM))
  sp  = lerp(0.5, 1.0, clamp01((v − CHARGE_SPEED_FROM) / (CHARGE_SPEED_TO − CHARGE_SPEED_FROM)))
  rate = (CHARGE_RATE_BASE + CHARGE_RATE_ANGLE·a)·sp·(scraping ? CHARGE_SCRAPE_MULT : 1)
  C   = min(C + rate·dt, LV3_THRESHOLD)
  level = C ≥ LV3 ? 3 : C ≥ LV2 ? 2 : C ≥ LV1 ? 1 : 0     // 上がった瞬間 driftLevel 発行
driftEnd == 'release' かつ level ≥ 1:  boost.apply(MT[level]) → driftEnd(release, level)、C=0
driftEnd == 'cancel':                    C=0（driftEnd(cancel)、小さな煙と「ぷしゅ」音）
ニアミス（ドリフト中）:                  C += NEAR_MISS_DRIFT_CHARGE（4.6）
```

| パラメータ（`config/boost.ts`） | 値 |
|---|---|
| `CHARGE_RATE_BASE` / `CHARGE_RATE_ANGLE` | 0.6 / 0.9 per s |
| `CHARGE_ANGLE_FROM` / `CHARGE_ANGLE_TO` | 12° / 32° |
| `CHARGE_SPEED_FROM` / `CHARGE_SPEED_TO` | 15 / 40 m/s |
| `CHARGE_SCRAPE_MULT` | 0.5 |
| `LV1_THRESHOLD` / `LV2_THRESHOLD` / `LV3_THRESHOLD` | 1.0 / 2.1 / 3.4 |

段階到達時間の目安（50 m/s でドリフト開始・アクセル全開・ステア保持。**ドリフト開始からの実測値**で、角度の立ち上がりを含む。`tests/miniTurbo.test.ts` の基準値 ±0.05 s）:

| ステア | 定常ドリフト角（3.4） | 定常 rate | Lv1（青） | Lv2（橙） | Lv3（紫） |
|---|---|---|---|---|---|
| 外（k=0） | 13.0° | 0.64/s | 1.58 s | 3.29 s | 5.31 s |
| ニュートラル（k=0.5） | 21.8° | 1.04/s | 1.04 s | 2.10 s | 3.34 s |
| 内（k=1） | 30.7° | 1.44/s | 0.79 s | 1.55 s | 2.46 s |
- 直線での小刻みドリフト（スネーク）は、外ステアだと Lv1 前に壁へ寄り、内ステアは向きが 30° 以上ずれるため実利が小さい。プレイテストで強すぎれば `CHARGE_RATE_BASE` を下げる。

### 3.7 ブースト（`gameplay/Boost.ts`）
**ソース表**

| source | 名称（ポップアップ） | 瞬間加速 dv | 持続 | capBonus | accel |
|---|---|---|---|---|---|
| `mt1` | MINI TURBO（青） | +2.5 m/s | 0.7 s | 0.08 | 12 m/s² |
| `mt2` | SUPER TURBO（橙） | +4.0 m/s | 1.2 s | 0.14 | 16 m/s² |
| `mt3` | ULTRA TURBO（紫） | +6.0 m/s | 1.8 s | 0.20 | 20 m/s² |
| `gate` | BOOST! | +6.0 m/s | 1.5 s | 0.28 | 24 m/s² |
| `nearMiss`（near） | NEAR MISS! | +1.5 m/s | 0.6 s | 0.06 | 8 m/s² |
| `nearMiss`（close） | CLOSE CALL!! | +2.5 m/s | 0.9 s | 0.10 | 10 m/s² |
| `land`（v1.1） | NICE LANDING! | +3.0 m/s | 0.8 s | 0.10 | 14 m/s² |
| `pin`（v1.1） | NEAR PIN! | +2.0 m/s | 0.8 s | 0.08 | 10 m/s² |
| `razor`（v1.1） | RAZOR PIN!! | +3.5 m/s | 1.2 s | 0.12 | 14 m/s² |
| `boso`（v1.1） | BOSOZOKU NEAR MISS!! | +7.0 m/s | 2.5 s | 0.30 | 26 m/s² |

**合成ルール**（加算で青天井にならないこと）
```
apply(src):
  addSpeed(car, src.dv·mult)                  // 鼻先方向（ドリフト中は速度ベクトル方向、復帰中は thrustHeadingShare で両者をブレンド）に加算、MAX_SPEED_ABS でクランプ
  if !active || src.capBonus ≥ capBonus: capBonus = src.capBonus; accel = src.accel
  remaining = min(BOOST_MAX_TIME, max(remaining, src.duration·mult))
  boost イベント発行
nearMiss(tier, mult):
  active なら remaining = min(BOOST_MAX_TIME, remaining + EXTEND[tier]·mult); addSpeed(dv·mult)
  そうでなければ apply(NEARMISS[tier], mult)
update(dt): remaining = max(0, remaining − dt)
env = remaining ≥ BOOST_FADE ? 1 : remaining / BOOST_FADE        // 最後の 0.35 s で線形フェード
mods: capBonus·env, accel·env
```

| パラメータ | 値 |
|---|---|
| `BOOST_MAX_TIME` | 3.0 s |
| `BOOST_FADE` | 0.35 s |
| `EXTEND.near` / `EXTEND.close` | +0.35 s / +0.6 s |
- 上限を超えた分は `OVERSPEED_DECEL`（6 m/s²）でなめらかに戻る（62→50 m/s で約 2 s）＝ブースト後も余韻が残る。

---

### 3.8 タッチ操作・スマホ対応（`core/TouchRouter.ts` / `ui/TouchControls.ts`、`config/touch.ts`）
- **表示条件**: `(pointer: coarse)` の端末、または最初の `pointerType === 'touch'` の入力で自動的にタッチ UI を表示。`?touch=1` で強制表示（PC で確認用）、`?touch=0` で無効。表示中は `<body>` に `touch-ui` クラスを付け、HUD をタッチ用レイアウトにする。
- **ボタン配置**（横画面前提、`env(safe-area-inset-*)` 分内側へ）:

| ボタン | 位置 | 動作 |
|---|---|---|
| `◀` `▶` ステアパッド | 左下 | 1 枚のパッド。押した指の x がパッド中央より左なら左、右なら右（中央 `STEER_DEADZONE` = 幅の 6 % はニュートラル）。指を離さず左右にスライドすると即切替 |
| `DRIFT`（大） | 右下 | 長押し＝Space。離すとミニターボ発動（3.6） |
| `BRAKE`（小） | DRIFT の左 | 長押し＝S |
| `↺` | 右上 | 即リトライ（R 相当、押した瞬間） |
| `AUTO ON/OFF` | ↺ の左 | オートアクセル切替（`settings.autoAccel` に保存） |

- **マルチタッチ**: Pointer Events を `pointerId` ごとに `TouchRouter` で追跡（左手ステア＋右手 DRIFT の同時押し・DRIFT だけ離す、が独立に成立）。押下時に `setPointerCapture` し、ボタン外へ指がずれても離すまで押下扱い。
- **押しっぱなし防止**: `pointerup` / `pointercancel` / `lostpointercapture`、window `blur`、`visibilitychange`（hidden）、リトライ、FINISH / RESULT への遷移で全タッチボタンを解放。
- **オートアクセル**: タッチ UI 有効かつ設定 ON（既定 ON）のとき、**PLAYING 中のみ** throttle 目標を 1 とする。ブレーキ（タッチ／キーボード）押下中は解除。READY / FINISH / RESULT では無効。
- **WRECKED（v1.1）**: ドライブ用パッドを隠し、**画面のどこをタップ／クリックしても即リトライ**（WRECKED に入った **後に** `pointerdown` した指の `pointerup` で発火。走行中から押しっぱなしの指を離しただけでは発火しない。さらに入ってから `WRECK_TAP_GUARD` = 0.25 s 以内の押下は無視）。↺ ボタンも有効。
- **ドライブ用パッド**（ステア・DRIFT・BRAKE）は READY / PLAYING のみ表示。リザルトの「↺ リトライ [R]」「次のコース ▶ [Enter]」はタップ／クリック可能（キー操作も維持）。
- **誤操作防止**: viewport `maximum-scale=1.0, user-scalable=no, viewport-fit=cover`。全体に `touch-action: none` / `user-select: none` / `-webkit-touch-callout: none`、`touchmove`・`gesturestart`・`dblclick`・ボタン上の `contextmenu` を preventDefault。
- **縦画面**: タッチ UI 表示中に縦向きなら「横向きでのプレイがおすすめです」を 6 s 表示して消す（遊ぶことはできる）。MT ゲージをパッドの上へ逃がす。
- **小画面**（高さ ≤ 500 px または幅 ≤ 640 px）: タイマー・中央文字・ポップアップ・リザルトの文字を縮小。タッチ UI 中はスピード表示を右上（↺ の下、62 % 縮小）へ移動。
- **描画**: coarse pointer 端末は `devicePixelRatio` 上限 `PIXEL_RATIO_MAX_MOBILE` = 1.5（PC は 2 のまま）。

## 4. トラフィック（一般車）・ニアミス・接触

### 4.1 車種

| type | 寸法 L×W×H | 表示 | 備考 |
|---|---|---|---|
| `sedan` | 4.4×1.8×1.4 m | `proceduralCar` の塗装違い | 既定 |
| `van` | 4.8×1.95×1.9 m | `proceduralCar` を縦に伸ばした派生（屋根を高く） | 非トラックの 25% |
| `truck` | 8.5×2.4×3.2 m | 新規 `proceduralTruck`（キャブ＋荷台箱） | 車線ごとの比率 |
| `bosozoku`（v1.1） | 4.4×1.8×1.3 m | `proceduralBosozoku`（セダン派生・ネオン・ハザード） | レア遭遇のみ（11.4）。蛇行する時間関数、接触で即クラッシュ |
- 塗装は `PALETTE.trafficPaints`（白・イエロー・スカイブルー・明るいオレンジ・ミント・ラベンダー）。暗いアスファルトに対し高コントラストな明色のみ（濃紺・黒・ダークグレーは使わない）。赤はプレイヤー専用で使わない。トラックの荷台は白、シャシー・バンパー類は濃色でメリハリを付ける。
- 視認性（`TrafficView`、パラメータは `TRAFFIC_VIEW`）: 全車種のリアに大きめの非照明（`MeshBasicMaterial`）高輝度赤テールランプ（幅 = 車幅 × 0.3、高さ 0.24 m。トラックは荷台扉＋上端コーナーマーカー、バンはハイマウント付き）。ウインカーは 0.34×0.2 m の明るいオレンジ。車体直下にフットプリント＋0.35 m の濃い接地影板（不透明度 0.55）。いずれも車種ごとの InstancedMesh に含め、描画は合計 ~28 draw calls 固定。
- 衝突箱 = L×W の OBB。

### 4.2 決定論的スケジュール生成（`gameplay/Traffic.ts: generateTraffic`）
コースの `TrafficDef`:
```ts
interface LaneStream { lane: number; speed: number; meet: [number, number]; truckRatio: number }
interface TrafficDef {
  seed: number;
  streams: LaneStream[];               // 車線ごとの流れ（同一車線は同一速度 → 追突しない）
  laneChangeProb: number;              // 1 台あたり
  handPlaced?: TrafficCarDef[];        // 手置き（ゲート前に遅いトラックを置く等）
}
interface TrafficCarDef { id: number; type: 'sedan'|'van'|'truck'; lane: number; s0: number; v: number;
  change?: { t: number; toLane: number; dur: number; toV?: number } }   // toV 省略時は v のまま
```
- **「出会い間隔」での指定**: 基準プレイヤー速度 `V_REF = 46 m/s` で走ったときに、その車線の車と `meet` m ごとに出会うように配置する。
  - 実車間 `gap = U(meet[0], meet[1])·(1 − v/V_REF)`（`U` はシード乱数）、ただし `gap ≥ TRAFFIC_MIN_GAP (28 m)`。
  - 配置範囲 `s0 ∈ [startS + SAFE_AHEAD, sEndRef]`、`sEndRef = goal·(1 − v/V_REF) + 60`（基準プレイヤーがゴールまでに出会う最後の車まで）。lap は `goal = L`、`s0` は巡回。
  - lap のみ、スタート直後に後ろから追突されないよう `s0 ∈ [L − SAFE_BEHIND, L)` には置かない。
- **車線変更**: 各車 `laneChangeProb` の確率。基準遭遇時刻 `t_meet = (s0 − startS)/(V_REF − v)` に対し `t = t_meet − U(1.5, 3.0)`、`toLane` は隣接する基本車線、`dur = 2.5 s`。開始 1.0 s 前からウインカー点滅（表示のみ、2 Hz）。速度は横移動と同じ smoothstep で移動先車線の流れの速度 `toV`（その車線の `LaneStream.speed`）へ移る（移動先の車列に追突・被追突し続けないため。位置は 4.3 の解析式）。
- **通過想定ゾーン**（`inPassZone`）: 時刻 t にプレイヤーが居うる区間 `[startS + PASS_V_MIN·max(0, t − PASS_T_LAG) − PASS_BEHIND, startS + PASS_V_MAX·t + PASS_AHEAD]`（遅いペース〜速いペース＋マージン。lap は巡回し、区間長が L 以上なら全周）。プレイヤーから見えない場所・時刻の重なりで一般車を間引かないよう、検証 1・2 はこのゾーン内だけで行う。
- **生成時検証**（決定論的に修正）: `t ∈ [0, timeLimit]` を 0.1 s 刻みで評価し（位置は事前計算）、
  1. 車線変更する車が **通過想定ゾーン内** に居る時刻に、移動先車線（車線変更中は両車線を占有とみなす）の車との車間が `TRAFFIC_MIN_GAP` 未満になるなら、まず反対側の隣接車線へ振り替え（生成車で両側に車線がある場合のみ1回。手置き車は振り替えない）、それでも駄目なら **取り消す**。変化がなくなるまで繰り返す。
  2. **通過想定ゾーン内** の車の前後 `WALL_WINDOW (12 m)` 以内に **全車線が埋まる** 時刻があれば、そのような「壁」に関与した回数が最多の車を **削除**（同数なら非トラック優先、さらに同数なら `id` 最大）。壁がなくなるまで繰り返す。
  3. `t ∈ [0, 5]` にスタート位置の前後 120 m に入る車は削除。
- 目安（bayside、`laneChangeProb 0.35`、20 シード平均）: 生成約 36 台 → 検証後 約 26 台（トラック約 4.6・車線変更約 4、各車線に分散）。生成時間 約 10 ms（リトライ毎に実行可）。
- 同じ `seed` と同じコースなら完全に同じ配置（テストで検証）。`generateTraffic(course, track, cfg?, seed?)` の `seed` 省略時は `TrafficDef.seed`。
- **シードの選び方**: 通常プレイはコース開始時および `R` リトライのたびに **ランダムシード** を生成して再配置する（上記の生成時検証はそのまま適用）。URL `?seed=N` 指定時は全ランで固定シード N。単体テスト・E2E（`RaceSim` を直接使う）はシード省略で `TrafficDef.seed`、または `RaceSimOptions.trafficSeed` で明示指定し決定論的に生成する。デバッグ表示（`?debug=1`）に現在のシードを表示し、`?seed=` で再現できる。

| パラメータ（`config/traffic.ts`） | 値 |
|---|---|
| `V_REF` | 46 m/s |
| `TRAFFIC_MIN_GAP` | 28 m |
| `SAFE_AHEAD` / `SAFE_BEHIND` | 120 m / 150 m |
| `WALL_WINDOW` | 12 m |
| `PASS_V_MIN` / `PASS_V_MAX` | 34 m/s / 58 m/s |
| `PASS_T_LAG` | 3 s |
| `PASS_AHEAD` / `PASS_BEHIND` | 100 m / 30 m |
| `LANE_CHANGE_DUR` | 2.5 s |
| `BLINK_LEAD` / `BLINK_HZ` | 1.0 s / 2 Hz |
| `VIEW_AHEAD` / `VIEW_BEHIND` | 450 m / 80 m |

### 4.3 位置の計算（`TrafficSim`）
```
u       = (t − t_c)/dur
v_j(t)  = v + (toV − v)·smoothstep(clamp01(u))   // 車線変更なし・toV 省略時は v
s_j(t)  = s0 + v·t + (toV − v)·F(t) + sb_j      // F = 0 (u≤0), dur·(u³ − u⁴/2) (0<u<1), (t − t_c) − dur/2 (u≥1)。lap は mod L
d_j(t)  = lerp(laneCenter(from), laneCenter(to), smoothstep(u)) + db_j
heading = ψ(s_j) + atan2(dd/dt, v_j(t))
押され量（接触時のみ変化、固定ステップで積分）:
  vb_s ← vb_s·exp(−dt/TRAFFIC_BUMP_TAU);  sb += vb_s·dt
  vb_d ← vb_d·exp(−dt/TRAFFIC_BUMP_TAU);  db += vb_d·dt;  abs(db) ≤ TRAFFIC_BUMP_MAX_LAT（超えたら vb_d=0）
  db  ← db·exp(−dt/TRAFFIC_RETURN_TAU)          // 自車線へ戻る
```
- open コースで `s_j > L + 50` または `< −50` は非表示・非判定。
- `nearby(sU, range, out)`: `abs(Δs) < range` の車を返す（s0 昇順の配列を車線ごとに保持し、二分探索で候補を絞る）。
- 描画: `[sU − VIEW_BEHIND, sU + VIEW_AHEAD]` の車だけ表示（モデルはプールから割当て）。

### 4.4 ニアミス判定（`gameplay/NearMiss.ts`）
```
各候補車 j（abs(Δs) < 40 m）について、Δs = s_j − sU_player（lap は折り返し）、Δd = d_j − d_player
zone = (CAR_LENGTH + L_j)/2 + NEAR_MISS_LONG_MARGIN
状態 'ahead'  : Δs > zone。Δs ≤ zone になったら 'overlap' へ（minGap=∞, touched=false）
状態 'overlap': gap = abs(Δd) − e_d − W_j/2（e_d は 2.9 の車体半幅）; minGap = min(minGap, gap)
               j と接触したら touched = true
               Δs < −zone になったら判定して 'done'
               Δs > zone に戻ったら（抜き返された）'ahead' に戻す（判定なし）
状態 'done'   : Δs > zone + NEAR_MISS_REARM のとき 'ahead' に戻す
判定: !touched かつ minGap ≤ NEAR_MISS_GAP かつ v ≥ NEAR_MISS_MIN_SPEED かつ (v_track − v_j) ≥ NEAR_MISS_MIN_REL
  tier = minGap ≤ NEAR_MISS_CLOSE_GAP ? 'close' : 'near'
  combo = (t − lastNearMiss ≤ NEAR_MISS_COMBO_WINDOW) ? combo + 1 : 1
  mult  = min(NEAR_MISS_COMBO_MAX_MULT, 1 + NEAR_MISS_COMBO_STEP·(combo − 1))
  boost.nearMiss(tier, mult);  drifting なら miniTurbo.addCharge(NEAR_MISS_DRIFT_CHARGE)
  nearMiss(tier, combo, side = sign(Δd), carId) を発行
```

| パラメータ（`config/boost.ts`） | 値 |
|---|---|
| `NEAR_MISS_GAP` / `NEAR_MISS_CLOSE_GAP` | 1.2 m / 0.5 m |
| `NEAR_MISS_LONG_MARGIN` | 1.0 m |
| `NEAR_MISS_MIN_SPEED` / `NEAR_MISS_MIN_REL` | 25 m/s / 6 m/s |
| `NEAR_MISS_COMBO_WINDOW` | 2.5 s |
| `NEAR_MISS_COMBO_STEP` / `NEAR_MISS_COMBO_MAX_MULT` | 0.25 / 2.0 |
| `NEAR_MISS_DRIFT_CHARGE` | 0.4 |
| `NEAR_MISS_REARM` | 8 m |
- 2 台の間を同時に抜けると 2 回発生する（コンボ ×2）。SE の多重再生は 0.08 s 以内をまとめる（7章）。
- v1.1: 暴走族は専用の閾値・報酬（tier `'boso'`、11.4）。ウォール・ニアピン（11.5）は同じ `combo` / `lastNearMiss` を共有する。空中で一般車の真上を未接触で飛び越えた場合は gap < 0 となり `close` として扱う（11.2）。
- ドリフト角が大きいほど `e_d` が大きくなり、同じ横位置でもニアミスになりやすい（ドリフトですり抜けると気持ちいい）。

### 4.5 接触応答（`physics/Collision.ts: collideCarMoving`）
```
候補: abs(Δs) < 15 m の一般車（OBB + 速度 vt_j = t(s_j)·v_j + n(s_j)·dd/dt + 押され速度）
c = obbContact(playerBox, box_j)（流用 SAT）。なければ次へ
押し出し: (x, z) += c.n·c.depth                      // n は j → player
vn = (vp − vt_j)·n。vn ≥ 0 なら次へ
impact = −vn
ignore_j > 0 または impact < CONTACT_SPEED:
   vp −= n·vn                                          // めり込み方向の相対速度だけ消す（罰なし）
   次へ
本接触:
   sev = clamp01(impact / TRAFFIC_FULL_IMPACT)
   J   = (1 + TRAFFIC_RESTITUTION)·impact               // 相対法線速度の総変化量
   dT  = min(J·TRAFFIC_SHARE, TRAFFIC_BUMP_MAX_DV)      // 一般車が受ける分（押され速度へ。法線の縦/横成分に分配）
   dP  = J − dT                                         // プレイヤーが受ける分 → 分離が保証される
   vp += n·dP
   接線相対速度 ×(1 − TRAFFIC_FRICTION·sev)
   vp += n(s)·side·TRAFFIC_SIDE_KICK·sev                // side = sign(d_player − d_j)、0 ならステア方向
   yawRate += side·TRAFFIC_YAW_KICK·sev
   ignore_j = TRAFFIC_IGNORE_TIME
   contact(kind:'traffic', sev, 接触点 = player中心 − n·(車体の n 方向半幅))
   sev ≥ TRAFFIC_DRIFT_CANCEL_SEV ならドリフト cancel
```

| パラメータ（`config/tuning.ts`） | 値 |
|---|---|
| `TRAFFIC_RESTITUTION` | 0.1 |
| `TRAFFIC_SHARE` | 0.5 |
| `TRAFFIC_BUMP_MAX_DV` | 14 m/s |
| `TRAFFIC_BUMP_TAU` / `TRAFFIC_RETURN_TAU` | 0.6 s / 2.0 s |
| `TRAFFIC_BUMP_MAX_LAT` | 1.0 m |
| `TRAFFIC_FRICTION` | 0.15 |
| `TRAFFIC_FULL_IMPACT` | 15 m/s |
| `TRAFFIC_SIDE_KICK` | 3 m/s |
| `TRAFFIC_YAW_KICK` | 0.8 rad/s |
| `TRAFFIC_IGNORE_TIME` | 0.4 s |
| `TRAFFIC_DRIFT_CANCEL_SEV` | 0.35 |
- 目安: 50 m/s で 24 m/s の車に追突 → `impact 26, J 28.6, dT 14, dP 14.6` → プレイヤー **約 35 m/s**（停止しない）、一般車は前へ約 8 m 押し出されて元の速度へ戻る。横からの擦り（横 3 m/s）なら前後速度の損失は 1 m/s 未満。
- 押され量は同一入力なら決定論的。ゴーストは一般車と干渉しない。

---

## 5. 加速ゲート・チェックポイント・計測・ゴースト・保存

### 5.1 加速ゲート（`gameplay/Gates.ts`）
- 形状: 路面のブーストパッド（長さ `GATE_LENGTH = 6 m`、幅 = `lanes × LANE_WIDTH − 0.4 m`）＋頭上のネオンアーチ（見た目のみ、衝突なし）。
- 判定: プレイヤー中心が `s ∈ [s_g − 3, s_g + 3]` かつ `d ∈ [d_g − w/2, d_g + w/2]` に入ったステップで発動（`d_g` は覆う車線の中心）。75 m/s でも 1 ステップ 0.63 m なので取りこぼさない。ゲートごとに 1 走行 1 回（lap は 1 周 = 1 回）。
- 効果: `boost.apply(GATE)`（3.7）。
- 配置原則（コースデータ作成時のルール）:
  1. **カーブ出口のイン側**の車線（右カーブなら右端車線）。インを攻めたドリフト → 解放ミニターボ → ゲートの連鎖を狙わせる。
  2. **遅い一般車が流れる車線**（左端車線）上。リスクとリターンの駆け引き。
  3. 各コースに 1 つは直線の中央車線に置く（入門用）。
  4. 連続するゲート同士は 150 m 以上離す。

### 5.2 計測・チェックポイント・ゴール（`gameplay/Timing.ts` / `RunSession.ts`）
- タイマー `t` は PLAYING の固定ステップごとに `dt` 加算（ゲーム時間）。
- 通過時刻はサブステップ補間: `t_cross = t_prev + dt·(s_line − sU_prev)/(sU − sU_prev)`（`sU_prev < s_line ≤ sU` のとき）。チェックポイントは順番どおりにのみ有効。
- ゴール: sprint は `goalS`、lap は `L`（`startS = 0`）を `sU` が超えた時刻。
- 内部は ms 整数 `Math.round(t·1000)` で保存・比較（NEW RECORD は `time_ms < best_ms`）。
- `RunSession`: `elapsed, splits_ms[], cpIndex, finished, dnf, maxSpeed, driftCount, mtCount[3], nearMissCount, maxCombo, gatesHit, contactsTraffic, contactsWall, wrongWayTime`。
- v1.1 追加: `outcome: 'running'|'goal'|'dnf'|'crash'|'courseOut'`、`endTime`、`hp`、`damageTaken`、`jumps`、`cleanLandings`、`maxAirTime`、`wallPins`、`razorPins`、`bosozokuMet`、`bosozokuNearMiss`。`crash` / `courseOut` は PB・スプリット・ゴースト・メダルを保存しない（`plays` は加算する）。

### 5.3 区間差分
- 比較対象: **PB 走行のスプリット** `best.splits_ms[i]`（ゴールを含む）。
- `delta = t_cross − best`（s）。表示は 0.01 s 単位に **四捨五入**、符号必須: `−0.24`（緑 `#3ddc84`）/ `+0.18`（赤 `#ff4d4d`）/ `±0.00`（白）。
- PB が無いときは時刻のみ表示（`CP1 0:12.34`）。
- 「理論ベスト」= 各区間（スタート→CP1、CP1→CP2、…→ゴール）の歴代最速区間タイムの和。リザルトに表示。
- タイム表示は `M:SS.cc`（1/100 未満は **切り捨て**）。

### 5.4 メダル
- コースデータの `medals`（gold/silver/bronze、s）より速ければ獲得。初期値は 8章（暫定、TASKS 4-12 のプレイテストで確定）。

### 5.5 ゴースト（`gameplay/Ghost.ts`、Phase 4）
- 記録: PLAYING 中、4 ステップごと（30 Hz、ゲーム時間）に `x, y, z, θ, sU`（Float32）＋ `flags`（Uint8: bit0 drifting, bit1 brake, bit2–3 MT段階, bit4 boost中, bit5 airborne（v1.1））を追記。`y` は斜路高さ・段差・空中高さ `h` を含めた描画用の値（11.2）なので、ゴーストもジャンプを再現する。50 s で 1,500 サンプル ≈ 31.5 KB。
- 保存: PB 更新時のみ。バイナリ（ヘッダ: magic `'HDAG'`, version, courseId, courseVersion, sampleRate, count）→ base64 → localStorage。
- 再生: `t_render` で隣接サンプルを線形補間（θ は最短角）。PLAYING 中のみ表示・ゴールした時点のサンプルで停止。半透明（opacity 0.35）・水色（`#7fd6ff`）の同型車体、衝突なし、自車と 3 m 以内では opacity を 0.15 に下げる。flags でブレーキランプとドリフト火花（簡易）を再現。
- ライブ差分: `ghostDelta = t − ghost.timeAt(sU)`（ゴーストが `sU` に達した時刻。`sU` はサンプル内で単調化してから二分探索）。HUD に 10 Hz で更新。
- `?ghost=0` または設定 OFF で非表示（記録は継続）。

### 5.6 保存（`save/SaveStore.ts`）
- キー: `hda.v1.save`（データ version 2。記録は **コースID × ゲームモード**（12 章）ごとに独立）
```json
{ "version": 2,
  "records": {
    "timeattack": {
      "bayside": { "courseVersion": 1, "bestMs": null, "bestSplitsMs": null, "bestSectorsMs": null,
                   "medal": null, "plays": 0 } },
    "survival": { } },
  "mode": "survival",
  "settings": { "volume": 0.8, "showGhost": true, "shake": 1.0, "fovFx": true, "speedLines": true,
                "autoAccel": true } }
```
- `mode`: コース選択で最後に選んだモード（未保存・不正値は `survival`）。`?mode=` 指定時はその起動中だけ上書きし、保存しない。
- ゴースト: キー `hda.v1.ghost.<mode>.<courseId>`（5.5）。
- `courseVersion` がコースデータと異なる場合、そのコース × モードの PB・スプリット・セクター・メダル・ゴーストは破棄（`plays` は残す）。
- **v1 からの移行**: `version: 1` のデータ（`courses.<id>`、HP 制で走った記録）は読み込み時に `records.survival` へ移し、`timeattack` は空で開始。旧ゴースト `hda.v1.ghost.<courseId>` は `hda.v1.ghost.survival.<courseId>` へ移して旧キーを削除し、その場で v2 として書き戻す。未知フィールドは保持。version 1/2 以外・JSON 破損は空データ。
- localStorage 例外（容量・プライベートモード）・JSON 破損は握りつぶしてメモリ保持へフォールバック。テストではストレージをスタブ注入。
- Phase 2 では `bestMs` と `bestSplitsMs` のみ実装し、残りは Phase 4。`settings.autoAccel`（3.8）は実装済み（他の settings フィールドは保持）。

### 5.7 DNF
- `elapsed ≥ timeLimit` で `FINISH`（dnf=true）。リザルトは `DNF` 表示、保存しない。

### 5.8 自動走行（`gameplay/Autopilot.ts`）
FINISH/RESULT の減速走行、タイトルのデモ（P4）、E2E テストのボットに使う純粋関数。
```
look = s + max(25, v·AP_LOOKAHEAD_TIME)
κmax = [s, look] の abs(kappa) 最大
vT   = min(AP_CRUISE, sqrt(GRIP_LAT_ACCEL·AP_GRIP_MARGIN / max(κmax, 1e-4)))
sprint: vT = min(vT, sqrt(2·AP_STOP_DECEL·max(0, L − AP_STOP_MARGIN − s)))   // 減速区間の端で止まる
throttle = v < vT − 1 ? 1 : 0;  brake = v > vT + 2 ? clamp01((v − vT)/8) : 0
targetLane: 既定 = 現在の車線。traffic 回避 ON のときは前方 AP_AVOID_DIST 以内に車がいる車線を避け（暴走族は蛇行帯の 2 車線を占有とみなす、11.4）、
            空いている隣接車線のうち最も前方が空いている方（同点は左）。隣接車線は AP_SIDE_CLEAR 後方までの
            並走車を「空き 0」とみなし、前方の空きが AP_SWITCH_MIN_GAP 未満なら移らない。
            車線変更中（ウインカー点滅〜完了）の一般車は移動元・移動先の両車線に居るとみなす
追従: 回避 ON で、前方の車のうち車線中心が |Δd| < AP_FOLLOW_LAT の最も近い車 j について
      vT = min(vT, max(0, v_j + AP_FOLLOW_K·(Δs − AP_FOLLOW_GAP)))           // 抜けないときは追突せず追従
kD   = min(AP_K_D, 1 / (v·AP_LAT_TAU))                                     // 高速での車線変更のオーバーシュート防止
ψdes = clamp(kD·(d − laneCenter(targetLane)), −0.3, 0.3)              // 正 = 左を向く
ff   = −atan(kappa(s)·WHEELBASE) / steerMaxRad(v)                     // 曲率フィードフォワード
steer = clamp(ff + AP_K_PSI·(ψ_rel − ψdes), −1, 1);  drift = false
```

| パラメータ（`config/autopilot.ts`） | 値 |
|---|---|
| `AP_LOOKAHEAD_TIME` | 1.4 s |
| `AP_GRIP_MARGIN` | 0.8（v1.2 で 0.9→0.8。R65 ヘアピン・360° ループの先読み減速に余裕を持たせ、ボットの壁接触 0 を保つ） |
| `AP_CRUISE` | 48 m/s（FINISH 時は 18 m/s） |
| `AP_K_D` / `AP_K_PSI` | 0.08 rad/m / 2.0 |
| `AP_AVOID_DIST` | 60 m |
| `AP_SIDE_CLEAR` / `AP_SWITCH_MIN_GAP` | 8 m / 20 m |
| `AP_FOLLOW_LAT` / `AP_FOLLOW_GAP` / `AP_FOLLOW_K` | 2.4 m / 14 m / 0.6 1/s |
| `AP_LAT_TAU` | 0.9 s |
| `AP_STOP_MARGIN` / `AP_STOP_DECEL` | 15 m / 6 m/s² |
| `AP_JUMP_ALIGN_DIST` | 60 m（v1.1） |
| `AP_BOSO_EXTRA` | 40 m（v1.1。暴走族の帯を占有とみなす前方距離 = `AP_AVOID_DIST` ＋ これ） |
| `AP_HAZARD_LEAD` | 150 m（v1.1。危険区間のこの手前から危険側の最外車線を使わない） |
- v1.1: ヘアピンは上の曲率先読みでそのまま減速する（R60 で vT ≈ 27.7 m/s、R65 で ≈ 28.8 m/s）。ジャンプ踏切の `AP_JUMP_ALIGN_DIST (60 m)` 手前からは車線変更を禁止し `ψdes = 0`（真っすぐ踏み切る）。空中は入力が効かないので出力は不問。危険区間は `AP_HAZARD_LEAD` 手前から危険側の最外車線を「占有」とみなして避ける（外側車線のままシケインに入ると 1〜3 m 膨らむため）。暴走族の帯・危険車線の上からの退避は、前方 `AP_AVOID_DIST` 以上空いた車線にだけ移り（隣が帯なら 1 車線越え）、無ければ車線を保って追従する（遅い車線への急な割り込みで追突しない）。ボットはウォール・ニアピンや暴走族のニアミスを狙わない（安全側）。E2E の合格条件に「ダメージ 0・コースアウト 0」を加える（10.5）。

---

## 6. カメラ・スピード演出（Juice）

### 6.1 チェイスカメラ（`config/camera.ts`、`CameraRig` 改修）

| キー | 値 | 備考 |
|---|---|---|
| `offset` | `{ x: 0, y: 2.9, z: −7.0 }` | 車ローカル（旧 3.6 / −7.4） |
| `lookAhead` | `12 + 0.1·v` m | 速いほど遠くを見る |
| `lookHeight` | 0.6 m | |
| `posRate` / `yawRate` / `yawRateDrift` | 9 / 8 / 3.5 1/s | 高速追従のため posRate を上げる |
| `velocityBlend` / `slideVelocityBlend` / `slideSlip` | 0.35 / 0.6 / 45° | 流用ロジック |
| `lateralDrift` / `rollPerSlip` / `rollMax` / `rollRate` | 0.9 m / 0.05 / 3° / 5 | 流用 |
| `bankFollow` | 0.5 | 路面バンクの半分だけカメラを傾ける |
| `minClearance` | 1.2 m | 2.7 |
| `near` / `far` | 0.1 / 1200 m | |
- y は `pose.y + offset.y` へ指数追従（`posRate`）。retry/READY では補間なしスナップ（流用）。

### 6.2 FOV・ドリー
```
fovT = FOV_BASE + FOV_SPEED·clamp01((v − 20)/(60 − 20)) + FOV_BOOST·boostEnv + (drifting ? FOV_DRIFT : 0) + kick
kick: boost イベントで kick += KICK[source]、kick ← kick·exp(−dt/KICK_TAU)
fov  += (min(fovT, FOV_MAX) − fov)·(1 − exp(−FOV_RATE·dt))
ドリー: offset.z = −7.0 − DOLLY_BOOST·boostEnv、offset.y = 2.9 − 0.3·boostEnv（低く・後ろへ）
```

| パラメータ | 値 |
|---|---|
| `FOV_BASE` / `FOV_SPEED` / `FOV_BOOST` / `FOV_DRIFT` / `FOV_MAX` | 62 / 14 / 9 / 3 / 92 |
| `KICK`（mt1/mt2/mt3/gate/nearMiss） | 3 / 5 / 8 / 10 / 2 |
| `KICK`（v1.1: land/pin/razor/boso） | 4 / 3 / 5 / 12（`FOV_MAX` は 92 のまま） |
| `KICK_TAU` / `FOV_RATE` | 0.35 s / 6 1/s |
| `DOLLY_BOOST` | 1.2 m |

### 6.3 カメラシェイク（`camera/Shake.ts`）
- Trauma 方式: `offset = SHAKE_MAX_OFFSET·trauma²·noise(t·SHAKE_FREQ)`、回転 `SHAKE_MAX_ROT·trauma²`、trauma は実時間で `SHAKE_DECAY`/s 減衰。設定 `shake`（0〜1）を乗算。

| 発生源 | trauma 加算 |
|---|---|
| 一般車接触 | +0.25 + 0.4·sev |
| 壁衝突 | +0.1 + 0.35·sev |
| 壁擦り中 | `max(trauma, 0.15)` |
| ゲート / mt3 / mt2 | +0.25 / +0.15 / +0.08 |
| 高速微振動 | `max(trauma, 0.06·clamp01((v − 50)/15))` |
| v1.1: ダメージ / クラッシュ / コースアウト / 突破 | +0.5 / +0.9 / +0.6 / +0.8 |
| v1.1: 着地 | +0.15 + 0.35·landSev |
| パラメータ | `SHAKE_MAX_OFFSET 0.25 m`、`SHAKE_MAX_ROT 1.5°`、`SHAKE_FREQ 25 Hz`、`SHAKE_DECAY 1.6 /s` |

### 6.4 スピードライン（`render/fx/SpeedLines.ts`）
- 画面全体のオーバーレイ（正射影の全画面クアッド＋ShaderMaterial、加算合成、本描画の後に `autoClear=false` で 1 パス）。
- 強度 `I = max(clamp01((v − 47)/(62 − 47)), 0.9·boostEnv) + pulse`、`pulse` は boost イベントで +0.4、τ 0.3 s で減衰、`I ≤ 1`。
- シェーダ: 画面中心からの極座標。角度を `SL_BINS = 180` 分割し、ハッシュ値が `1 − (0.08 + 0.25·I)` を超える bin だけ線を出す。半径方向に `fract(r·3 − time·SL_SPEED + hash·10) < SL_LEN` の帯を流す。内側マスク `smoothstep(SL_INNER, SL_INNER + 0.3, r)`、`SL_INNER = lerp(0.30, 0.18, I)`。色は白 → boost 中はシアン寄り。不透明度 `0.55·I`。
- パラメータ（`config/fx.ts`）: `SL_BINS 180`、`SL_SPEED 2.4`、`SL_LEN 0.12〜0.3（I で補間）`、`SL_OPACITY 0.55`

### 6.5 アフターファイア（青い炎、`render/fx/Afterfire.ts`）
- 位置: `CarModel.exhausts`（procedural car にマフラー2本を追加: x=±0.35, y=0.32, z=−L/2）。
- 形状: 加算合成のコーン 2 層（外炎 `#2f7bff` α0.6 / 芯 `#d6ecff`）、−Z 方向に伸びる。
- 長さ `len = boostEnv·(0.5 + 0.25·srcLevel)·(1 + 0.25·noise(t·40))` m（srcLevel: mt1=1, mt2=2, mt3/gate=3）。
- 発動時ポップ: 0 / 70 / 140 ms に閃光スプライト（0.6 m、40 ms）＋破裂音（7章）。ニアミスは 1 発のみ。

### 6.6 火花
- 共通: `render/fx/Particles.ts`（InstancedMesh プール、加算合成、細長い箱 0.04×0.04×0.25 m を速度方向へ向ける、**ゲーム時間で更新**、retry で全消去）。プール 768。
- **ドリフト火花**（後輪2輪の接地点: 車ローカル x=±(W/2 − 0.15), z=−WHEELBASE/2）:

  | 段階 | 色 | 発生率（1輪） |
  |---|---|---|
  | Lv0（チャージ中） | 灰色の粉塵 `#c8c2b8` | 20/s |
  | Lv1 | 青 `#3fa9ff` | 70/s |
  | Lv2 | 橙 `#ff9a1f` | 70/s |
  | Lv3 | 紫 `#c04bff` | 90/s |
  - 初速 = 車速×0.6 ＋ 外向き ±1.5 m/s ＋ 上 2〜4 m/s ＋ 後方 3 m/s（ランダム）、重力 12 m/s²、寿命 0.18〜0.35 s、生成時は白→段階色。
  - 段階が上がった瞬間: 40 粒バースト＋後輪位置にリング閃光（0→2.5 m / 0.2 s）。
- **衝突火花**: 色 `#ffd36b`→`#ff7a1a`。一般車接触で 30 粒バースト（接触点）。壁擦り中は壁側の前後コーナーから 150/s、初速は接線方向×0.5 ＋ 上＋外向き。

### 6.7 タイヤスモーク・スキッドマーク（Phase 3 後半・任意）
- スモーク: ドリフト中に後輪から 25/s、`#f4f4f4` α0.5、寿命 0.6 s、サイズ 0.3→1.4 m、上昇 0.6 m/s（旧仕様 4.6 を流用）。
- スキッドマーク: 後輪2本の帯（幅 0.22 m、y=+0.01、リングバッファ 4000 セグメント、ドリフト中のみ）。

### 6.8 車体表現（流用＋追加）
- 流用: タイヤ回転、前輪ステア角、サスペンションのロール/ピッチ、ブレーキランプ・バックランプ。
- 追加: トラックの y・勾配ピッチ・バンクロールを車体ルートへ合成（回転順 `YXZ`: y=θ, x=−atan(grade), z=bank）。
- ドリフトホップ: ドリフトボタン押下からの経過 `pressAge < HOP_TIME (0.14 s)` の間、車体 y += `HOP_HEIGHT (0.22 m)·sin(π·pressAge/HOP_TIME)`（見た目のみ。ステアなしで押しても跳ねる）。
- ブースト中はテールランプを `emissiveIntensity 0.8` に（ブレーキ時 1.6 を優先）。

### 6.9 沿道オブジェによる流速感（8.5 で配置）
- 街灯（両側交互 36 m ごと）、橋脚（32 m ごと）、パラペット上のレール、カーブ外側の矢印板（R < 160 m の区間に 12 m ごと）、ビル群（左右の前列・後列）が一定間隔で流れ去ることで速度を体感させる。
- 照明・フォグ（`config/lighting.ts` 変更）: `fogNear 150` / `fogFar 650`、`skyRadius 1000`、影は車追従の固定範囲 `shadowHalf 45 m`（`fitStage` 廃止）。

### 6.10 TimeFx
- PLAYING 中は常に timeScale = 1（タイムの公平性のため）。ジャンプ中もスローにしない。
- FINISH で NEW RECORD のとき: 実時間 0.5 s だけ timeScale 0.4 → 0.3 s で 1.0 へ戻す。
- WRECKED（v1.1、計測終了後なので公平性に影響しない）: crash は実時間 0.7 s だけ 0.3 → 0.3 s で 1.0、courseOut は 0.5 s だけ 0.5 → 0.3 s で 1.0。
- PAUSED（P4）: 0。

---

## 7. サウンド（Web Audio、すべてプロシージャル）

### 7.1 構成（`src/audio/`）
- `masterGain(volume)` → `DynamicsCompressor(threshold −18 dB, ratio 4)` → destination。バス: `engineBus 0.9`、`sfxBus 1.0`、`uiBus 0.8`。
- AudioContext は BOOT で生成（suspended）、最初のキー入力で `resume()`。
- すべて EventBus 駆動（ループ音は毎フレーム `update(state)` でパラメータを `setTargetAtTime(τ=0.03)`）。
- ワンショットは同時発音 24 まで（超えたら最古を停止）。同種 SE が 0.08 s 以内に重なったら 1 つにまとめる。

### 7.2 SE 一覧（パラメータは `config/audio.ts`）

| SE | 生成方法 | トリガ |
|---|---|---|
| エンジン | sawtooth ＋ square（+7 cent）→ WaveShaper（ソフトクリップ k=2）→ lowpass（Q 0.8）。仮想6速: シフト速度 `[0, 13, 22, 31, 40, 49, 75] m/s`、ギア内 `rpm = 0.42 + 0.58·(v − lo)/(hi − lo)`、`f0 = 40 + 150·rpm` Hz。cutoff `= 600 + 2600·throttle·rpm + 800·boostEnv`、gain `0.07 + 0.07·throttle + 0.03·boostEnv`。シフトアップ時 60 ms だけ gain ×0.6。READY 中は空ぶかし `rpm = 0.3 + 0.6·throttle` | 常時（READY〜RESULT） |
| ターボ音 | sine `1600 + 1400·boostEnv` Hz、gain `0.035·boostEnv` | ブースト中 |
| 風切り | ノイズループ → lowpass `300 + 40·v` Hz、gain `0.015 + 0.07·clamp01((v − 25)/40)` | 常時 |
| スキール | ノイズループ → bandpass `1100·(1 + 0.08·level)` Hz Q 2.2、gain `0.12 + 0.10·k`（attack 40 ms / release 90 ms） | ドリフト中 |
| チャージ音 | sine、`f = [220, 330, 440, 587][level]·(1 + 0.5·段階内進捗)`、gain 0.025 | ドリフト中 |
| 段階アップ | triangle 単音 Lv1 C6(1047) / Lv2 E6(1319) / Lv3 G6(1568) 110 ms ＋ 1オクターブ上 sine 30% | `driftLevel` |
| ブースト炸裂（MT） | ノイズ → lowpass 5000→500 Hz / 0.45 s（gain 0.28 + 0.06·level）＋ sine サンプ 110→45 Hz / 0.22 s（gain 0.5）＋ 破裂音 25 ms × 3（bandpass 900 Hz Q 1.2、0/70/140 ms） | `boost(mt*)` |
| ゲート | MT と同じ炸裂 ＋ 上昇ウーッシュ（ノイズ bandpass 400→3200 Hz / 0.35 s, 0.25）＋ キラッ（sine 2093+2637 Hz / 0.25 s, 0.08） | `boost(gate)` |
| ニアミス | ウーッシュ（ノイズ bandpass 2600→700 Hz / 0.3 s, 0.3、StereoPanner `side·0.8 → 0`）＋ ディン（sine `1568·2^((combo−1)/12)`、最大 +7 半音、0.12 s） | `nearMiss` |
| チェックポイント | PB より速い: 880→1320 Hz（各 90 ms）/ 遅い: 660→440 Hz / PB なし: 880 Hz 単音。sine, 0.15 | `checkpoint` |
| カウントダウン | square 440 Hz 100 ms ×3 → GO 880 Hz 300 ms（0.12） | `countdown` |
| 一般車接触 | ノイズ → lowpass 500 Hz / 0.15 s（`0.5·(0.4 + 0.6·sev)`）＋ 金属音（square 190 & 283 Hz / 90 ms, `0.12·sev`）。任意: 相手のクラクション（square 392+494 Hz / 0.35 s, 0.06, パン） | `contact(traffic)` |
| 壁衝突 / 擦過 | ノイズ → lowpass 350 Hz / 0.12 s（`0.4·sev`）／ 擦過ループ: ノイズ → bandpass 2800 Hz Q 5、gain `0.05 + 0.12·clamp01(v/50)` | `contact(wall)` / `scrape` |
| ドリフト消失 | ノイズ → highpass 1500 Hz / 0.12 s（0.1） | `driftEnd(cancel)` |
| ゴール | triangle C5-E5-G5-C6（各 90 ms）→ 和音 0.8 s。NEW RECORD は 1 オクターブ上のアルペジオを追加 | `goal` |
| 逆走 | square 110 Hz 200 ms ×2 | `wrongWay(on)` |
| ダメージ（v1.1） | 一般車接触 SE ×1.3 ＋ 警告ビープ（square 880→660 Hz 各 90 ms, 0.1） | `damage` |
| クラッシュ（v1.1） | ノイズ → lowpass 1200→200 Hz / 0.9 s（0.6）＋ 金属音 3 連（square 150/223/310 Hz, 0/60/140 ms）＋ ガラス（ノイズ highpass 5000 Hz / 0.25 s, 0.15）。エンジン・ループ音は 0.2 s で停止 | `crash` |
| 踏切 / 着地（v1.1） | 踏切: 上昇ウーッシュ（ノイズ bandpass 500→1800 Hz / 0.3 s, 0.15）、空中はエンジン rpm を +0.15（空転感）／ 着地: sine サンプ 90→40 Hz / 0.2 s（`0.3 + 0.4·sev`）＋ ノイズ lowpass 600 Hz / 0.1 s。clean は「キラッ」（ゲートと同じ）を追加 | `takeoff` / `land` |
| コースアウト（v1.1） | 下降ホイッスル（sine 1400→300 Hz / 1.0 s, 0.1）→ 遠い衝突（ノイズ lowpass 300 Hz / 0.4 s, 0.25、1.1 s 遅延）。breach は壁衝突 SE（sev=1）を先に鳴らす | `courseOut` |
| ウォール・ニアピン（v1.1） | active 中: ノイズ → bandpass 4000 Hz Q 8、gain `0.08·(1 − g/PIN_GAP)`、壁側へパン ／ award: キン（sine 2637+3136 Hz / 0.15 s, 0.1）＋ ニアミスのディン（コンボ音程共有） | `wallPin` |
| 暴走族（v1.1） | 排気ループ: sawtooth 70 Hz ＋ ノイズ lowpass 400 Hz（距離減衰 `1/(1 + Δs/30)`、パン）／ ホーン: square 5 音のメロディ（各 0.12 s, 0.08、半音階の上下）を 3〜5 s ごと（t から決定論的に）、200 m 以内のみ ／ 発見時: 警告チャイム（triangle 1319→1047 Hz ×2） | `bosozoku` / 常時 |
- FINISH のスロー中は、エンジン周波数に `timeScale^0.5` を乗算し、master に lowpass（cutoff 2000 Hz）を一時挿入。

---

## 8. コース設計

### 8.1 一覧

| # | id | 名称 | 種別 | 車線 | 全長 L | 計測距離 | 想定タイム（上手い〜初心者） | 解放 |
|---|---|---|---|---|---|---|---|---|
| 1 | `bayside` | ベイサイド・ハイウェイ（入門） | sprint | 3 | 2734 m | 2480 m（30→2510） | 50〜62 s | Phase 1 |
| 2 | `midtown` | ミッドタウン・ループ（中級・ヘアピン＆シケイン） | lap | 3 | 1763 m | 1763 m | 42〜50 s（暫定） | Phase 4 |
| 3 | `skyline` | スカイライン・ジャンクション（上級・JCT ヘアピン＆360° ループ＆ジャンプ） | sprint | 4 | 2999 m | 2755 m（30→2785） | 60〜72 s（暫定） | Phase 4 |
- 全長・境界 s は検証スクリプトでタートル積分した値（スプライン化で ±0.1%）。弧長差 550 m 以上の区間同士の最小水平距離は bayside v2 ≈ 298 m、midtown v2 ≈ 132 m（2 つのヘアピンの往復路）、skyline v3 ≈ 102 m（ループと後続シケイン）で、いずれも 2.8-5a（≥ 100 m）を満たす。立体交差は skyline のループ終盤が自分の進入路（s ≈ 1500）の上を中心線の y 差 ≈ 13 m で越える 1 か所（2.8-5b）。
- v1.1 の新要素の配置: midtown = ヘアピン ×2・シケイン・高欄付きジャンプ ×1・危険区間 ×1、skyline = JCT ヘアピン ×1・360° JCT ループ（2.8-9 上はヘアピン扱い）・シケイン・段差ジャンプ（高欄なし、ゲート直後）×1・危険区間 ×1。bayside は形状を変えず（PB 維持）、耐久・突破・ニアピン・暴走族のみ適用（任意の v3 調整案は 8.2 末尾）。

### 8.2 ベイサイド・ハイウェイ（入門）
- 狙い: R90〜125 の中速コーナー（90〜135°）と切り返しの S 字 2 か所でドリフトとミニターボを覚える。主要コーナーはすべて全開グリップの限界半径（50² / GRIP_LAT_ACCEL ≈ 156 m）より小さく、**グリップ全開ではアウトの壁に膨らみ、タイトドリフト（DRIFT_ALAT_TIGHT 26 m/s²）＋ MT でインを抜けると速い**曲率バランス。中盤の 135° 右で Lv3 を狙える。合流部で幅を使ったすり抜けを体験。
- `version 2`（v1 の PB・ゴーストは破棄）、`origin { x:0, y:14, z:0, heading:0 }`、`lanes 3`、`startS 30`、`startLane 1`、`goalS 2510`、`timeLimit 120`

| # | セグメント | 始点 s | 備考 |
|---|---|---|---|
| 1 | straight 200 | 0 | スタート直線 |
| 2 | arc R170 +50°（右） | 200 | ウォームアップ（グリップで可） |
| 3 | straight 140 | 348 | ゲート G1 |
| 4 | arc R100 −95°（左） | 488 | 最初のドリフトポイント（Lv2〜3） |
| 5 | straight 120 | 654 | CP1 |
| 6 | arc R115 +60°（右） | 774 | S 字 1 前半 |
| 7 | arc R115 −60°（左） | 895 | S 字 1 後半（切り返し） |
| 8 | straight 160, rise +4 | 1015 | 左合流（加速車線） |
| 9 | arc R90 +135°（右） | 1175 | 見せ場（Lv3） |
| 10 | straight 150, rise −4 | 1387 | ゲート G2・CP2 |
| 11 | arc R125 −50°（左） | 1537 | S 字 2 前半 |
| 12 | arc R125 +50°（右） | 1646 | S 字 2 後半（切り返し） |
| 13 | straight 140 | 1755 | |
| 14 | arc R105 −90°（左） | 1895 | 90° 左 |
| 15 | straight 130 | 2060 | ゲート G3・CP3 |
| 16 | arc R170 +35°（右） | 2190 | 最終キンク |
| 17 | straight 440, rise −2 | 2294 | ゴール 2510、以降は減速区間 |
- `extraLanes`: `{ side:'left', sStart:1030, sTaper:1100, sEnd:1170 }`
- `checkpoints [700, 1450, 2120]`
- `gates`: `{ s:420, lane:1 }`（直線中央・入門）、`{ s:1395, lane:2 }`（右135°出口のイン）、`{ s:2068, lane:0 }`（90°左出口のイン＝遅い車線）
- `traffic`: seed 101、`laneChangeProb 0.35`

  | lane | speed | meet | truckRatio |
  |---|---|---|---|
  | 0 | 20 m/s | [130, 200] | 0.3 |
  | 1 | 24 m/s | [150, 230] | 0.1 |
  | 2 | 28 m/s | [200, 300] | 0 |
- `medals`（暫定）: gold 52.00 / silver 57.00 / bronze 66.00（Autopilot ボット＝グリップのみ・ドリフト無しで 64.9 s、壁接触 0。グリップ全開（減速なし）では主要 5 コーナーで計 20 回壁接触）
- `scenery`: seed 11、デッキ高 14〜18 m、前列ビル密度 0.9。海は自動配置（8.5。bayside はスタート直線の左＝+X 側）
- v1.1: `bosozoku { sRange: [700, 2000] }`。`jumps` / `hazards` なし（形状・version 2 のまま）。
- **v3 調整案（任意・要ユーザー確認。採用時は `version 3` で PB・ゴースト破棄）**: (a) 最終直線に高欄付きキッカー `{ s: 2340, fence: true }`（ゴール 2510 の手前で着地＝入門向けの見せ場）。(b) 最終キンク（#16 右 R170）のアウト＝左に危険区間 `{ sStart: 2200, sEnd: 2280, side: 'left' }`。(c) ヘアピンは入れない（入門コースの R90〜125 構成を維持）。

### 8.3 ミッドタウン・ループ（中級・ヘアピン＆シケイン、v2）
- 狙い: 都心環状線の **180° ヘアピン（R60）×2** と連続シケイン・S 字で、ブレーキ・タイトドリフト・切り返しの判断が問われる。ヘアピンは全開グリップ限界（R60 で約 31 m/s = 111 km/h、タイトドリフトで約 39.5 m/s）を大きく下回るため、手前の上り直線で減速＋ドリフト進入 → 出口の MT・ゲートで取り返す。周回なので同じ区間を詰めていく楽しさ。
- **点対称の半周を 2 回繰り返して閉合**（下表 ×2。後半は始点 s + 881.4。半周の累積ヨーが −180° なので自動的に閉じる）。`origin { x:0, y:16, z:0, heading:0 }`、`lanes 3`、`startS 0`、`startLane 1`、`timeLimit 90`
- v1 レイアウト（R70 最小・L 1788 m）は未実装のまま廃止（TASKS 4-4 は v2 で実装）。

| # | セグメント | 始点 s（前半） | 備考 |
|---|---|---|---|
| 1 | straight 160 | 0 | スタート/フィニッシュ直線（後半はジャンプ） |
| 2 | arc R110 −35° | 160 | シケイン（左） |
| 3 | arc R110 +35° | 227 | シケイン（右）切り返し |
| 4 | straight 100, rise +5 | 294 | 上り・ヘアピン手前の減速区間（ブレーキングボード 150/100/50 m） |
| 5 | arc R60 +180°（右） | 394 | **ヘアピン**（目玉） |
| 6 | straight 70 | 583 | 立ち上がり → ゲート |
| 7 | arc R90 −60° | 653 | S 字（左） |
| 8 | arc R90 +60°, rise −5 | 747 | S 字（右）・下り。前半のみアウト（左）が危険区間 |
| 9 | straight 40 | 841 | （次の半周の #1 と合わせて 200 m の直線） |
- 半周 881.4 m、L = 1762.8 m、累積ヨー −360°（右回り）、閉合誤差 0。最大勾配 0.080（#8 の下り。上限ちょうどのため、スプライン検証で超える場合は rise を −4.8 にする）。
- `checkpoints [600, 1200]`（ゴール = 1 周）
- `gates`: `{ s:300, lane:1 }`（シケイン出口の直線中央・入門）、`{ s:590, lane:2 }`（ヘアピン 1 出口のイン）、`{ s:1182, lane:0 }`（後半シケイン出口・遅い車線）、`{ s:1470, lane:2 }`（ヘアピン 2 出口のイン）
- `jumps`: `{ s:930, fence:true }`（後半の S/F 直線上の高欄付きキッカー。46 m/s で約 53 m 飛び、シケイン手前で着地）
- `hazards`: `{ sStart:760, sEnd:840, side:'left' }`（前半 S 字・右カーブのアウト。工事区間の仮設）
- `bosozoku`: `{ sRange: [250, 1500] }`
- `traffic`: seed 202、`laneChangeProb 0.2`

  | lane | speed | meet | truckRatio |
  |---|---|---|---|
  | 0 | 19 m/s | [90, 150] | 0.25 |
  | 1 | 23 m/s | [110, 170] | 0.1 |
  | 2 | 27 m/s | [140, 220] | 0 |
- `medals`（暫定）: gold 45.00 / silver 49.00 / bronze 56.00（ボット 53.6 s。TASKS 4-12 で確定）
- `scenery`: seed 22、デッキ高 16〜21 m、ビル密度 1.0（高層多め＝最も「谷間」感が強い）

### 8.4 スカイライン・ジャンクション（上級、v3）
- 狙い: 4 車線・高密度トラフィック・2 箇所の合流・大きな起伏。上り直線の左合流 → 長い右スイーパーで Lv3 → 下りで **JCT の 180° ヘアピン（R65、左）** へフルブレーキ進入 → 立ち上がりで右合流 → **360° JCT ループ**（R65→70→80→85 と開いていく右の螺旋。16.5 m 上りながら自分の進入路の真上を越える＝立体交差、2.8-5b）→ シケイン（アウトに危険区間）→ 最終右の出口ゲートから **段差ジャンプ（高欄なし）** でゴールへ飛び込む。
- `version 1`、`origin { x:0, y:14, z:0, heading:0 }`、`lanes 4`、`startS 30`、`startLane 1`、`goalS 2785`、`timeLimit 120`
- v2 レイアウト（L 2483 m、S 字＋ヘアピン 1 つ）は TASKS 4-5 で v3 に置き換えた（未公開のため version は 1 のまま）。

| # | セグメント | 始点 s | 備考 |
|---|---|---|---|
| 1 | straight 160 | 0 | スタート |
| 2 | arc R200 +30° | 160 | |
| 3 | arc R100 −75° | 265 | タイト左 → G1 |
| 4 | straight 140, rise +7 | 396 | 上り・CP1 |
| 5 | straight 200, rise +6 | 536 | G2・左合流 |
| 6 | arc R140 +100° | 736 | 長い右スイーパー（Lv3）→ G3 |
| 7 | straight 180, rise −8 | 980 | 下り・ヘアピン手前の減速区間（ブレーキングボード 150/100/50 m）・CP2 |
| 8 | arc R65 −180°（左）, rise −4 | 1160 | **JCT ヘアピン**（目玉。グリップ限界 約 32 m/s、タイトドリフト 約 41 m/s） |
| 9 | straight 100, rise −4 | 1364 | 立ち上がり → G4・右合流 |
| 10 | straight 120 | 1464 | ループ進入路（ループ終盤が頭上を通過。最低点 y 11 m） |
| 11 | arc R65 +90°, rise +3.5 | 1584 | **360° JCT ループ**（右・上り）… |
| 12 | arc R70 +90°, rise +4.5 | 1686 | |
| 13 | arc R80 +90°, rise +4.5 | 1796 | |
| 14 | arc R85 +90°, rise +3.5 | 1922 | … 進入路の上を越える（中心線の y 差 ≈ 13 m）→ G5 |
| 15 | straight 120, rise −4 | 2055 | CP3 |
| 16 | arc R100 +40° | 2175 | シケイン（右） |
| 17 | arc R100 −40° | 2245 | シケイン（左）切り返し。アウト（右）が危険区間 |
| 18 | straight 120, rise −6 | 2315 | 下り |
| 19 | arc R110 +80°, rise −2 | 2435 | 最終右 → G6 |
| 20 | straight 410 | 2589 | G6 → 段差ジャンプ → ゴール 2785、以降は減速区間（213.6 m） |
- L = 2998.6 m（タートル＝スプライン、v1.2 の正確な接線で一致）。標高: 14 → 27（s 736）→ 11（ヘアピン出口〜ループ進入）→ 27（ループ頂上 s 2055）→ 15 m（ゴール）。最大勾配 7.5%、最小 R 65 m（ヘアピンとループ入口）。
- 2.8 上の扱い: #8 は単独のヘアピン、#11〜#14 は「同方向 arc の連続」で合計 360°・最小 R65 のヘアピン（2.8-9。直前 100 m は #10 の直線）。立体交差は #10（s ≈ 1500、y 11 m）と #14 終盤（s ≈ 1956、y ≈ 24 m）の 1 か所で、2.8-5b のクリアランス 10 m を満たす。2.8-5a の最小分離はループ（s ≈ 1642）とシケイン（s ≈ 2194）の 102 m。
- `extraLanes`: `{ side:'left', sStart:560, sTaper:640, sEnd:720 }`、`{ side:'right', sStart:1369, sTaper:1414, sEnd:1462 }`（ヘアピン出口の JCT 合流。合流ランプの根元はヘアピンを横切らないよう接線方向に伸ばす、8.5）
- `checkpoints [530, 1100, 2110]`
- `gates`: `{ s:400, lane:0 }`（タイト左出口のイン）、`{ s:600, lane:1, lanes:2 }`（直線中央）、`{ s:985, lane:3 }`（スイーパー出口のイン）、`{ s:1370, lane:0, lanes:2 }`（ヘアピン出口のイン）、`{ s:2062, lane:3 }`（ループ出口のイン）、`{ s:2595, lane:2, lanes:2 }`（最終右出口のイン → ジャンプ）
- `jumps`: `{ s:2685, drop:1.5 }`（高欄なし。ゲート G6 の 90 m 後、ゴールの 100 m 手前で踏切。斜めに踏み切ると高欄を越えて COURSE OUT。踏切後 120 m は 1.5 m 下がったデッキ＝ゴールのガントリーも下段、段差面は黄黒縞）、`hazards`: `{ sStart:2250, sEnd:2330, side:'right' }`（シケイン後半・左カーブのアウト）、`bosozoku`: `{ sRange: [600, 2400] }`（TASKS 5-15 で投入・2.8-7/8 を検証済み）。
- `traffic`: seed 303、`laneChangeProb 0.25`

  | lane | speed | meet | truckRatio |
  |---|---|---|---|
  | 0 | 18 m/s | [70, 120] | 0.35 |
  | 1 | 22 m/s | [80, 130] | 0.15 |
  | 2 | 26 m/s | [100, 150] | 0.05 |
  | 3 | 30 m/s | [120, 180] | 0 |
- `medals`（暫定）: gold 62.00 / silver 68.00 / bronze 78.00（計測距離 2755 m・ボット 75.5 s。TASKS 4-12 で確定）
- `scenery`: seed 33、デッキ高 11〜27 m、前列ビル密度 0.85、後列は超高層（skyscraper）中心

### 8.5 景観生成
**HighwayDeck（`render/builders/HighwayDeck.ts`）** — `DECK_DS = 2 m` ごとのリングで断面を押し出し、チャンク（200 m）ごとにマージ。
- 路面: `wallLeft(s)〜wallRight(s)`、`asphaltTexture()` 流用（UV: u = d/4, v = s/8）。
- 区画線（路面 +0.01 m、`polygonOffset`）: 車線境界は白破線（幅 0.15 m、線 8 m / 間 12 m）、外側線は白実線（幅 0.2 m）、加速車線との境界は太破線（幅 0.3 m、6 m / 6 m）。
- パラペット: 高さ 1.0 m・天端幅 0.35 m のコンクリート（`#c9c6bf`）＋天端に金属レール（`#dfe4ea`、y 1.0〜1.15）。デッキ側面〜下面（厚さ 1.4 m）。
- カーブ矢印板: R < 160 m の区間で外側パラペットに 12 m ごと（0.8×0.8 m、黄地に黒の山形、Canvas テクスチャ）。
- スタート/ゴールライン: 市松模様の帯（幅 2 m）＋頭上ゲート（`START` / `GOAL` パネル）。チェックポイント: 頭上ガントリー（`CP1` パネル、通過時に 0.3 s 発光）。
- 合流ランプ（装飾）: `sStart` の手前 120 m から外側斜め下に伸びるランプ道路（衝突なし）。
- 立体交差（v1.2、2.8-5b）: 上のデッキの橋脚は下のデッキのフットプリント（＋柱幅/2＋1 m）上なら省略（径間を延ばす）、下のデッキの街灯は上のデッキの下（腕の届く 2.5 m を含む）なら省略（`render/builders/StackedLayout.ts`）。地上の側道・歩道はチャンクごとに `polygonOffset` をずらして重なりの z-fighting を防ぐ。合流ランプの根元は、手前の道路がランプと逆側へ曲がる場合（ヘアピン出口の合流）は弦ではなく `sStart` の接線方向に伸ばす。
- v1.1: ジャンプ台・段差（11.2）、危険区間（パラペット欠損・赤白ポール・点滅標識、11.3）、ヘアピン予告看板・ブレーキングボード・縁石（11.5）を同じチャンクに bake する（点滅・発光部のみ別メッシュ）。

**沿道・地上（Kenney GLB を `config/cityAssets.ts` に追加）**

| 用途 | モデル（`public/models/city/`） | 配置 |
|---|---|---|
| 橋脚 | `roads/bridge-pillar-wide`（なければ `bridge-pillar`） | 32 m ごと、デッキ中心の真下。高さはデッキ下端まで Y 方向に伸長（非一様スケール可）。横梁はプロシージャル箱 |
| 街灯 | `roads/light-curved`（交互に `light-square`） | 左右のパラペット上に交互 36 m（左 s=36k、右 s=36k+18）、腕は路面中央向き |
| 道路標識 | `roads/sign-highway` / `sign-highway-wide` / `sign-highway-detailed` | CP の 150 m 手前と合流部の手前、路肩外側。高さは実測して 6 m 目安に調整 |
| 工事資材（任意） | `roads/construction-barrier` / `construction-cone` | 合流部のゼブラ帯 |
| 前列ビル | `commercial/building-a〜n`（scale 10） | 地上の側道沿い（下記） |
| 後列ビル | `commercial/building-skyscraper-a〜e`（scale 10） | 前列の背後 |
| 遠景 | `commercial/low-detail-building-a〜n`（scale 20） | スカイライン散布 |

**HighwayCityLayout（`render/builders/HighwayCityLayout.ts`、純粋TS・テスト対象）**
- 高架の真下に地上の側道（幅 24 m、`asphaltTexture`）＋歩道（両側 4 m、`sidewalkTexture` 流用）。
- 前列: 中心線から横 `CORRIDOR_HALF = 16 m` 以遠に、カタログ（GLB 実寸フットプリント）から乱数で選んだビルを店先を道路側に向けて並べる。オフセット曲線上の距離で間隔を詰め（隙間 0.3 m）、`polygonsOverlap`（流用）で既存ビル・コース全体の回廊（全サンプルから 16 m 以内）と重なるものは捨てる（カーブ内側で自然に間引かれる）。密度パラメータで 10% 程度は空き地（広場）にする。
- 後列: 前列の奥 `ROW_GAP 0.5 m` に超高層。
- 中距離列（`row: 'mid'`）: 前列・後列のさらに外側、中心線から `MID_ROW_D = [60, 92] m`（各列の手前面）の 2 列。前列＋超高層カタログから選び、オフセット曲線に沿って隙間 0.5〜5 m で並べる（15% は 14〜30 m の横道）。他区間の中心線から `手前面距離 − 4 m` 以内に入るものは捨てる。チャンク単位で bake されるため draw call は増えない。
- 遠景: コース外接矩形 +400 m の範囲に 260 棟、中心線から 70 m 以上。
- 遠景シルエット（`towers`、`render/builders/SkylineTowers.ts`）: 中心線から 300〜1050 m に約 500 棟のプロシージャル高層ビル（6 種のサイズ型 × `InstancedMesh` = 6 draw calls、影なし）。45% は 4 か所のダウンタウン・クラスタ（半径 320 m、高い型ほど出やすい）。窓テクスチャ（ガラス＋明色スパンドレル帯）×インスタンス色。シーンの fog（150〜650 m）では消えるため、専用ヘイズ（150〜1150 m で地平線色へ、far 1200 m の手前で完全に溶ける）に差し替える。
- 海: コース外接矩形の 4 辺のうち、中心線サンプルが辺から 250 m 以内に最も多い辺の外側 `SEA_OFFSET 130 m` を岸壁線とし、幅 `SEA_WIDTH 700 m` の水面（地面 −1.2 m）＋岸壁を置く。地面は岸壁線で切る。ビル・シルエットは水面から `QUAY_MARGIN 12 m` 以上離す。
- 地面: 街区テクスチャ（90 m ブロック × 3×3 で 1 リピート。車道 14 m・歩道 3 m、広場／駐車場／公園）。
- すべて `mulberry32(scenery.seed)` で決定論的（シルエットは別ストリーム）。各ビルに `chunk = floor(s/CHUNK_LENGTH)` を持たせ、`CityModels` はチャンク単位で `bakeStatic`（流用）する。

| パラメータ（`config/highwayCity.ts`） | 値 |
|---|---|
| `GROUND_STREET_HALF` / `SIDEWALK` | 12 m / 4 m |
| `CORRIDOR_HALF` | 16 m |
| `ROW_GAP` / `BUILDING_GAP` | 0.5 m / 0.3 m |
| `PLAZA_CHANCE` | 0.1 |
| `SKYLINE_COUNT` / `SKYLINE_MARGIN` / `SKYLINE_MIN_DIST` | 260 / 400 m / 70 m |
| `MID_ROW_D` / `MID_ROW_CHANCE` | [60, 92] m / 0.85 |
| `SEA_OFFSET` / `SEA_WIDTH` / `QUAY_MARGIN` | 130 m / 700 m / 12 m |
| `SILHOUETTE.COUNT` / `MIN_DIST` / `MAX_DIST` | 520（試行上限）/ 300 m / 1050 m |
| `SILHOUETTE.HAZE_NEAR` / `HAZE_FAR` | 150 m / 1150 m |
| `PILLAR_SPACING` / `LAMP_SPACING` / `CHEVRON_SPACING` | 32 / 36 / 12 m |

---

## 9. UI / HUD

### 9.1 レイアウト（PLAYING）
```
┌───────────────────────────────────────────────────────────────────────────┐
│ BAYSIDE HIGHWAY                  0:23.47                 GHOST  −0.32       │
│ [■■■■■■■■■■■■□□□□□□|□□□□□□□□|□□□□] GOAL   PB 0:35.12                       │
│                                  CP2  −0.24（緑）                           │
│                                                                             │
│                              NEAR MISS!  ×3                                 │
│                                                                             │
│                                                          ┌────────────┐     │
│                      MT ▕███▏▕███▏▕██░▏  SUPER           │   212      │     │
│                                                          │   km/h     │     │
│                                                          │ BOOST ▰▰▰▱ │     │
└──────────────────────────────────────────────────────────┴────────────┴─────┘
```

### 9.2 要素

| 要素 | 位置 | 仕様 |
|---|---|---|
| コース名 | 左上 | 小さめ、`STAGE n` 表記は廃止。右隣にモードバッジ `TIME ATTACK`（青）/ `SURVIVAL`（赤）（12 章） |
| 現在タイム | 上中央 | `M:SS.cc`、等幅、最も大きい文字。DNF 3 s 前から赤点滅 |
| PB | タイム下 | `PB 0:35.12`（無ければ非表示） |
| ゴースト差 | 右上 | `GHOST −0.32`（緑/赤、10 Hz 更新、ゴースト無しで非表示） |
| 区間差分 | タイム下 | CP 通過時 2.5 s 表示、`CP2 −0.24`。色は 5.3。表示開始時に 0.15 s で拡大→等倍 |
| 進行度バー | 左上 | 横バー、CP の目盛り、自車（赤）とゴースト（水色）のマーカー。`sU / goal` |
| スピード | 右下 | km/h 整数の大きな数字＋円弧ゲージ（CSS conic-gradient、0〜270 km/h）。ブースト中はシアンに発光 |
| ブーストゲージ | スピード下 | 残り時間 `remaining / BOOST_MAX_TIME` のバー。フェード中は点滅 |
| 耐久 HP（v1.1） | スピード上 | `HP ▮▮`（2 セグメント）。被弾で該当セグメントが赤く点滅して消え、HP 1 の間は残り 1 本が赤橙で 1 Hz 脈動＋画面四隅に赤いビネット（不透明度 0.25 で脈動）。TIME ATTACK ではゲージ・ビネット・ダメージ白煙を出さない |
| ニアピン（v1.1） | 壁側の画面端 | ウォール・ニアピン active 中のみ、縦長ゲージ（余白 g: PIN_GAP=緑 → PIN_RAZOR_GAP=赤）と `PIN 23m`（距離カウンタ）。11.5 |
| 暴走族警告（v1.1） | 中央上 | `⚠ BOSOZOKU!` マゼンタ点滅 2 s（11.4） |
| WRECKED（v1.1） | 中央 | `CRASH!`（赤）/ `COURSE OUT!`（橙）を拡大→小刻みに揺れて定着、下段に `[R] / タップでリトライ`。タイム・PB 差は出さない |
| ミニターボゲージ | 下中央 | 3 セグメント（青/橙/紫）。各セグメントは段階内の充填率で満ちる。ドリフト中のみ表示、段階アップ時にフラッシュ。右に段階名 `MINI` / `SUPER` / `ULTRA` |
| カウントダウン | 中央 | `3` `2` `1` `GO!`（流用） |
| 逆走 | 中央上 | `WRONG WAY` 赤点滅 |
| FINISH | 中央 | `FINISH!` ＋ タイム ＋ PB差（`NEW RECORD!` は金色） |
| デバッグ | 左下 | `?debug=1` のみ（9.6） |

### 9.3 ポップアップ（`ui/Popups.ts`）
- 中央やや上に最大 3 つ積む。表示 0.8 s（拡大 0.12 s → 保持 → 上へ 20 px 浮きながらフェード）。

| テキスト | 色 | トリガ |
|---|---|---|
| `NEAR MISS!` / `CLOSE CALL!!`（コンボ 2 以上で `×n`） | 白 / 黄 | `nearMiss` |
| `MINI TURBO` / `SUPER TURBO` / `ULTRA TURBO` | 青 / 橙 / 紫 | `boost(mt*)` |
| `BOOST!` | シアン | `boost(gate)` |
| `DAMAGE!`（v1.1） | 赤 | `damage`（HP 1 になったとき） |
| `NICE LANDING!`（v1.1） | 黄緑 | `boost(land)` |
| `NEAR PIN! 32m` / `RAZOR PIN!! 41m`（v1.1、IN/OUT を小さく併記） | 黄 / 橙 | `wallPin(award)` |
| `BOSOZOKU NEAR MISS!!`（v1.1） | マゼンタ→シアンの虹色グラデーション、通常の 1.3 倍サイズ、表示 1.2 s | `nearMiss(boso)` |

### 9.4 リザルト
```
  BAYSIDE HIGHWAY
  0:34.87        NEW RECORD!  (−0.25)
  ● GOLD
  ─ SPLITS ─────────── TIME ──── PB差
  CP1                  0:14.21   −0.10
  CP2                  0:26.02   −0.31
  GOAL                 0:34.87   −0.25
  理論ベスト 0:34.52
  ─ STATS ──────────────────────────────
  最高速 241 km/h ／ ドリフト 7 回 ／ ミニターボ 青2・橙3・紫1
  ニアミス 9（最大コンボ ×4）／ ゲート 3/3 ／ 接触 一般車 1・壁 2
  ジャンプ 1（NICE LANDING 1）／ ニアピン 3（RAZOR 1）／ 暴走族 ×2 ／ 残り HP 1
  [R] リトライ   [Enter] 次のコース   [G] ゴースト ON/OFF   [Esc] タイトル
```
- コース名の右にモードバッジ（12 章）。NEW RECORD・PB差・スプリット差・メダル・理論ベストはすべて走行中モードの記録と照合する。
- Phase 1 の MVP はタイム・PB差（メモリ内）・`[R]/[Enter]` のみ。スプリット表は Phase 2、メダル・理論ベスト・統計は Phase 4。

### 9.5 タイトル・コース選択（Phase 4）
- タイトル: ロゴ `HIGHWAY DRIFT ATTACK`（仮）、背景は自動走行デモ（Autopilot、トラフィックあり）、`PRESS ANY KEY`。
- コース選択: カード 3 枚（名称・難易度・種別と距離・PB・獲得メダル・メダル目標タイム・プレイ回数）、←→ / Enter・Space、カードのタップ（選択中を再タップで開始）。Esc でタイトル、O で設定。
- モード切替（12 章）: 上部のタブ `TIME ATTACK` / `SURVIVAL (HP)`。↑↓・W/S・M キー、クリック・タップで切替。切替えると即保存し、各カードの PB・メダル・プレイ回数をそのモードの記録で再描画する。
- `?course=N` なしで起動するとタイトルから。デモはタイトル時点のコースを自動走行（未計測・一般車あり）、sprint は終端の `DEMO_RESTART_MARGIN (80 m)` 手前でスタートに戻す。
- 設定（5.6、`ui/SettingsMenu.ts`）: 音量（10% 刻み）・カメラシェイク（25% 刻み）・FOV 演出・スピードライン・ゴースト表示。コース選択とポーズから開き、変更は即保存・即反映（`AudioEngine.setVolume` / `CameraRig.shakeScale` / `CameraRig.fovFx` / `SpeedLines.enabled`）。↑↓ 項目、←→ 変更、Esc / O で閉じる。

### 9.6 URL パラメータ・デバッグ

| パラメータ | 効果 |
|---|---|
| `?course=N` | N 番目（1始まり）のコースで直接 READY（`?stage=N` は互換エイリアス） |
| `?debug=1` | lil-gui パネル、FPS・draw calls、物理値（v, vF, slip, s, d, ψ_rel, charge, boost）、衝突箱・トラックサンプル・壁線の可視化 |
| `?ghost=0` | ゴースト非表示 |
| `?traffic=0` | 一般車なし（デバッグ） |
| `?seed=N` | 一般車の配置シードを N に固定（再現デバッグ。省略時は開始・リトライごとにランダム） |
| `?bot=1` | 自動走行で走らせる（デバッグ・デモ） |
| `?city=0` | ビル群なしでコースを構築（描画負荷の確認用） |
| `?touch=1` / `?touch=0` | タッチ UI を強制表示 / 無効（省略時は自動判定、3.8） |
| `?bosozoku=1` / `?bosozoku=0` | 暴走族を確定出現 / 無効（省略時は抽選 `BOSO_CHANCE`、11.4）。`?bosozoku=snake` / `?bosozoku=trio` でパターンも固定して確定出現 |
| `?mode=timeattack` / `?mode=survival` | ゲームモードを指定（12 章。その起動中のみ、保存しない。省略時は最後に選んだモード、初回は `survival`） |
| `?nodamage=1` | ダメージ・クラッシュ無効（演出確認・コース走り込み用。コースアウトは有効）。モードとは独立したデバッグフラグで、記録は現在モードに保存される |
- lil-gui グループ: 走行 / グリップ / ドリフト / ミニターボ / ブースト / 壁・接触 / トラフィック / ニアミス / カメラ・FOV / 演出 / オーディオ / 耐久・コースアウト / ジャンプ / 暴走族 / ニアピン（v1.1）。追加ツール: `s へテレポート`（スライダー）、`一般車停止`、`接触無効`、`ダメージ無効`、`コースアウト無効`、`暴走族を今すぐ出す`（同じシードで確定出現に再抽選し、先頭車を現在の sU + 300 m に置いて再生成。そのランのみ、リトライで元に戻る）、`TUNING を JSON 出力`。デバッグ表示に HP・`h`・`vy`・ニアピン状態・暴走族の有無とパターンを追加。

---

## 10. ディレクトリ構成・モジュール設計

### 10.1 ツリー（Phase 4 完了時）
```
src/
├─ main.ts
├─ core/        Game.ts  Input.ts  StateMachine.ts  TimeFx.ts  EventBus.ts
├─ config/      tuning.ts  track.ts  boost.ts  traffic.ts  camera.ts  fx.ts  audio.ts  hud.ts
│               autopilot.ts  highwayCity.ts  lighting.ts  palette.ts  cityAssets.ts  race.ts
│               damage.ts  jump.ts  bosozoku.ts（v1.1）
├─ physics/     ★Three非依存
│  ├─ math2d.ts  CarPhysics.ts  Collision.ts  WallCollision.ts
│  └─ track/    CatmullRom.ts  PathBuilder.ts  Track.ts  TrackTracker.ts  JumpProfile.ts（v1.1）  Stacking.ts（v1.2）
├─ gameplay/    ★Three非依存
│               RunSession.ts  MiniTurbo.ts  Boost.ts  Traffic.ts  NearMiss.ts  Gates.ts
│               Timing.ts  Ghost.ts  Autopilot.ts  RaceSim.ts（1.4 の処理順。ゲームと E2E で共用）
│               Damage.ts  Wreck.ts  Airborne.ts  CourseOut.ts  WallPin.ts  Bosozoku.ts（v1.1）
│               CourseRules.ts（2.8 の検証。テストと共用）
├─ courses/     CourseTypes.ts  bayside.ts  midtown.ts  skyline.ts  index.ts   ★データのみ
├─ states/      ReadyState.ts  PlayingState.ts  FinishState.ts  ResultState.ts  WreckedState.ts（v1.1）
│               (P4) TitleState.ts  CourseSelectState.ts  PausedState.ts
├─ render/
│  ├─ Renderer.ts  CarView.ts  GhostView.ts  TrafficView.ts  CourseBuilder.ts
│  ├─ assetLoader.ts  geometry.ts  textures.ts
│  ├─ car/      CarMesh.ts  proceduralCar.ts  proceduralTruck.ts  proceduralBosozoku.ts（v1.1）
│  ├─ builders/ HighwayDeck.ts  HighwayProps.ts  HighwayCityLayout.ts  layoutUtils.ts
│  │            CityModels.ts  Buildings.ts  Props.ts  GateView.ts
│  │            JumpRampView.ts  HazardView.ts  HairpinSigns.ts（v1.1）  StackedLayout.ts（v1.2）
│  └─ fx/       Particles.ts  DriftSparks.ts  ContactSparks.ts  Afterfire.ts  SpeedLines.ts
│               Smoke.ts  SkidMarks.ts  DamageSmoke.ts  WreckFx.ts（v1.1：破片・落下・着地火花）
├─ camera/      CameraRig.ts  Shake.ts
├─ audio/       AudioEngine.ts  EngineSound.ts  LoopSounds.ts  Sfx.ts
├─ ui/          Hud.ts  Popups.ts  ResultScreen.ts  format.ts  styles.css
│               (P4) TitleScreen.ts  CourseSelect.ts  PauseMenu.ts
├─ save/        SaveStore.ts
└─ debug/       DebugPanel.ts
tests/
   math2d  collision  carPhysics  drift  wallCollision  catmullRom  pathBuilder  track  tracker  courses
   miniTurbo  boost  traffic  trafficSim  trafficCollision  nearMiss  gates  timing  ghost  saveStore
   autopilot  highwayCityLayout  e2e.bayside  e2e.midtown  e2e.skyline  determinism
   damage  wreck  jumpProfile  airborne  courseOut  wallPin  bosozoku（v1.1）  stacking（v1.2）
```

### 10.2 主要インターフェース
```ts
// physics/math2d.ts
interface Pose2 { x: number; z: number; heading: number }

// physics/track/Track.ts
interface TrackPoint { x: number; y: number; z: number; psi: number; kappa: number; grade: number; bank: number }
interface TrackFrame extends TrackPoint { s: number; d: number }
class Track {
  readonly length: number; readonly closed: boolean; readonly ds: number; readonly lanes: number;
  sampleAt(s: number, out: TrackPoint): TrackPoint;
  toWorld(s: number, d: number, out: { x: number; y: number; z: number }): typeof out;
  project(x: number, z: number, hintS: number, out: TrackFrame): TrackFrame;
  wrapS(s: number): number; deltaS(a: number, b: number): number;   // a − b（closed は折り返し）
  laneCenter(lane: number): number; wallLeft(s: number): number; wallRight(s: number): number;
}
class TrackTracker { s: number; sU: number; d: number; frame: TrackFrame; reset(s0: number): void; update(x: number, z: number): void }

// physics/CarPhysics.ts
interface DriveInput { throttle: number; brake: number; steer: number; drift: boolean }
interface PhysicsMods { capBonus: number; boostAccel: number }
interface CarState { x; z; heading; vx; vz; yawRate; steer; gripBlend; slip; reverseTimer; reverseEngaged;
  drifting: boolean; driftDir: -1 | 0 | 1; driftTime: number; driftHeld: boolean; driftArm: number;
  driftEnd: 'none' | 'release' | 'cancel'; pressAge: number }   // pressAge: ドリフトボタン押下からの経過 s（ホップ表示用）
function stepCar(s: CarState, inp: DriveInput, dt: number, p: Tuning, mods: PhysicsMods): void;
function endDrift(s: CarState, reason: 'release' | 'cancel'): void;
function addSpeed(s: CarState, dv: number, p: Tuning): void;
function gripEase(g: number): number;                       // smoothstep（3.3 復帰）
function thrustHeadingShare(s: CarState, p: Tuning): number; // 復帰中の駆動方向ブレンド（3.3）

// physics/WallCollision.ts
interface WallHit { side: -1 | 0 | 1; impact: number; sev: number; scraping: boolean }
function collideWalls(s: CarState, f: TrackFrame, track: Track, p: Tuning, out: WallHit): WallHit;

// physics/Collision.ts
interface MovingObb extends Obb { vx: number; vz: number }
interface BoxHit { index: number; impact: number; sev: number; nx: number; nz: number; px: number; pz: number; dT: number }
function collideCarMoving(s: CarState, boxes: readonly MovingObb[], ignore: (i: number) => boolean,
  p: Tuning, out: BoxHit[]): number;   // 本接触の件数

// gameplay
class MiniTurbo { charge: number; level: 0 | 1 | 2 | 3; update(car: CarState, dt: number, scraping: boolean): 1 | 2 | 3 | 0; addCharge(c: number): void; reset(): void }
class Boost { remaining: number; readonly env: number; apply(src: BoostSourceId, car: CarState, mult?: number): void;
  nearMiss(tier: 'near' | 'close', mult: number, car: CarState): void; update(dt: number): void; mods(out: PhysicsMods): PhysicsMods; reset(): void }
function generateTraffic(course: CourseDef, track: Track): TrafficCarDef[];
class TrafficSim { reset(): void; step(t: number, dt: number): void; nearby(sU: number, range: number, out: TrafficCarState[]): number;
  boxes(out: MovingObb[]): number; bump(index: number, dvLong: number, dvLat: number): void }
class NearMissTracker { update(t: number, player: PlayerFrame, cars: readonly TrafficCarState[], touched: ReadonlySet<number>): NearMissEvent | null; reset(): void }
class Gates { update(sUPrev: number, sU: number, d: number): number /* gate index or -1 */; reset(): void }
class Timing { update(sUPrev: number, sU: number, tPrev: number, t: number): TimingEvent | null; reset(): void }
class GhostRecorder { step(t: number, sample: GhostSample): void; encode(meta: GhostMeta): string; clear(): void }
class GhostPlayer { static decode(b64: string): GhostPlayer | null; sampleAt(t: number, out: GhostSample): GhostSample; timeAt(sU: number): number }
function autopilot(car: CarState, f: TrackFrame, track: Track, cars: readonly TrafficCarState[] | null, cfg: AutopilotConfig, out: DriveInput): DriveInput;

// v1.1（11章）
// PhysicsMods に airborne: boolean を追加。WallHit に breach: boolean, gap: number を追加。
// Track に hasWall(s, side: -1 | 1): boolean を追加（危険区間）。TrafficCarDef.type に 'bosozoku'、weave?: WeaveDef を追加。
type RunOutcome = 'running' | 'goal' | 'dnf' | 'crash' | 'courseOut';
class JumpProfile { constructor(jumps: readonly JumpDef[]); rampHeight(s: number): number; deckOffset(s: number): number;
  lipCrossed(sUPrev: number, sU: number): number /* jump index or -1 */ }
class Damage { hp: number; invuln: number; update(hits: readonly BoxHit[], n: number, cars: readonly TrafficCarState[], dt: number): DamageEvent | null; reset(): void }
class Wreck { start(car: CarState, side: -1 | 1): void; step(car: CarState, dt: number): void }   // クラッシュ後の滑走・スピン
class Airborne { airborne: boolean; h: number; vy: number; airTime: number;
  update(sUPrev: number, sU: number, f: TrackFrame, car: CarState, dt: number, out: AirEvent): AirEvent; wallsActive(fence: boolean): boolean; reset(): void }
function checkCourseOut(f: TrackFrame, track: Track, air: Airborne, wall: WallHit, p: Tuning): 'edge' | 'jump' | 'breach' | null;
class WallPin { state: 'idle' | 'active' | 'cooldown'; update(f: TrackFrame, wall: WallHit, air: Airborne, v: number, dt: number, combo: ComboState): WallPinEvent | null; reset(): void }
interface WeaveDef { dMid: number; amp: number; freq: number; phase: number }
function rollBosozoku(course: CourseDef, track: Track, seed: number, mode: 'auto' | 'on' | 'off', pattern?: 'snake' | 'trio'): TrafficCarDef[];   // 0〜3 台
```

### 10.3 依存の向き
`states → (gameplay, physics, render, camera, audio, ui, save)`。`physics` は他モジュールに依存しない。`gameplay` は `physics` と `config` のみ。`courses` は型だけを `physics/track`・`gameplay` から参照。`render / audio / ui / camera` は `EventBus` を購読し、ゲーム状態は読み取り専用で参照する。

### 10.4 非機能要件
- 60 fps（ミドル帯ノートPC内蔵GPU、1920×1080、`devicePixelRatio` 上限 2。モバイルは上限 1.5、3.8）。目安: draw calls ≤ 250、三角形 ≤ 1.2M（チャンクカリング後）。
- 初回ロード < 3 s（GLB 事前ロード込み）、JS バンドル < 400 KB gzip（three.js 込み）。
- コース切替時のビルド < 300 ms（キャッシュ後 0 ms）。都市モデルのベイクが数百 ms かかるため、TITLE / COURSE_SELECT / RESULT 中に未ビルドのコースを `PREWARM_DELAY (1 s)` ごとに 1 コースずつ先にビルドしておく（走行中はしない）。
- フォグカリング（`render/builders/FogCull.ts`）: 都市チャンクの外接球が「ビュー深度 − 半径 > fogFar」なら非表示（フォグ色＝空の地平色に完全に溶けている部分なので見た目は不変）。
- 即リトライはフレーム落ちなし（リセットは O(一般車数) の値の書き換えのみ、アロケーションなし）。

### 10.5 テスト方針
- 純粋ロジック（physics / gameplay / track / HighwayCityLayout / SaveStore）は単体テスト必須。
- E2E（Node 上で固定ステップを回す）: Autopilot ボットで各コースを完走できること、時間が想定範囲内であること、同一入力で 2 回走らせて全状態が一致すること（決定論）。
- v1.1: E2E は「ダメージ 0・コースアウト 0・`outcome === 'goal'`」も確認する。暴走族は `RaceSimOptions.bosozoku`（既定 `'off'`＝既存テストの結果を変えない）で `'on'` を指定したケースを各コース 3 シード以上追加。決定論テストは暴走族 ON・ジャンプありのコースでも 2 回一致を確認する。クラッシュ・コースアウトは入力列を与えた単体テストで再現する（11.7）。
- 描画・音は手動確認（`npm run dev`、`?debug=1`）。各タスクの完了条件に確認手順を書く。

---

## 11. スリル要素（v1.1：耐久・ジャンプ・コースアウト・暴走族・ヘアピン＆ウォール・ニアピン）

既存設計を崩さないための共通ルール:
- 新ロジックはすべて `src/gameplay/`（壁・トラック拡張は `src/physics/`）の Three.js 非依存の純粋 TS。乱数はシード付き `mulberry32` のみで、**同一入力列＋同一シード → 同一結果**（0.3）を維持する。
- 縦方向は空中高さ `h` の 1 次元積分だけを追加する（前提 2）。平面物理は `PhysicsMods.airborne` で空中モードに切り替わるだけ。
- ラン終了条件に `crash` / `courseOut` を追加（前提 5）。どちらも `WRECKED` 状態（1.2）へ入り、`R` / Enter / タップで 1.3 の即リトライ。PB・スプリット・ゴースト・メダルは保存しない。
- 数値は新規 `config/damage.ts` `config/jump.ts` `config/bosozoku.ts`、既存 `config/tuning.ts`（壁）・`config/boost.ts`（ブースト源・ニアピン）・`config/track.ts`（ヘアピン）に置き、lil-gui から調整できる（9.6）。

### 11.1 耐久（HP）とクラッシュ（`gameplay/Damage.ts` / `gameplay/Wreck.ts`、`config/damage.ts`）
> SURVIVAL モードのみ（12 章）。TIME ATTACK ではステップ 10 を実行しない（HP 減少・クラッシュなし、接触は 4.5 の減速・押し出しのみ）。
**ダメージ判定**（1.4 ステップ 10。入力は `collideCarMoving` の本接触 `BoxHit`、4.5）
```
invuln = max(0, invuln − dt)
各 本接触 hit（impact < CONTACT_SPEED の罰なし接触・ignore 中は BoxHit にならない＝対象外）:
  type = cars[hit.index].type
  invuln > 0 なら スキップ                                      // 1 回の衝突の連鎖で二重に減らない
  dmg = type == 'bosozoku' ? BOSO_DAMAGE                        // 11.4（即クラッシュ）
      : hit.sev < DAMAGE_SEV ? 0                                 // 軽い横擦り・かすりはノーダメージ
      : type == 'truck' ? DAMAGE_TRUCK : DAMAGE_CAR
  dmg > 0: hp = max(0, hp − dmg); invuln = DAMAGE_IFRAME; damage(hp, dmg, type) 発行
           hp == 0: crash(type, side = sign(d_player − d_j)、0 なら +1) 発行、run.outcome = 'crash'
```
- 目安（`sev = impact / TRAFFIC_FULL_IMPACT(15)`）: 50 vs 24 m/s の追突 → sev 1.0 → 普通車・バン 1／トラック 2（即クラッシュ）。横からの擦り（横 3 m/s）→ sev 0.2 → 0。車線変更してきた車に斜めに当たる（法線 6 m/s）→ 0.4 → 0、8 m/s → 0.53 → 1。**ニアミス狙いの軽い接触ではダメージにならない**。
- 壁衝突・着地ではダメージを受けない（壁の危険は 11.3 のコースアウトで表現）。
- HP は走行性能に影響しない（ペナルティは「次は無い」緊張感と演出のみ）。HP は 1 走行で回復しない。
- `?nodamage=1` / lil-gui「ダメージ無効」で dmg を常に 0（イベントも出さない）。

| パラメータ（`config/damage.ts`） | 値 |
|---|---|
| `HP_MAX` | 2 |
| `DAMAGE_SEV` | 0.45（impact ≈ 6.75 m/s） |
| `DAMAGE_CAR` / `DAMAGE_TRUCK` / `BOSO_DAMAGE` | 1 / 2 / 2 |
| `DAMAGE_IFRAME` | 1.0 s |
| `CRASH_SLIDE_TAU` / `CRASH_SPIN_RATE` / `CRASH_SPIN_TAU` | 0.9 s / 7 rad/s / 0.8 s |
| `CRASH_BANNER_DELAY` / `COURSE_OUT_BANNER_DELAY` | 0.5 s / 0.9 s（実時間） |

**クラッシュ（outcome = 'crash'）**
- 発生ステップ: `run.endTime = t`（タイマー停止）、ドリフトは `cancel`（MT 消失）、ブースト残量 0、HUD は `WRECKED` 表示へ。
- 以降の固定ステップ（`Wreck.step`、決定論のまま継続）: 入力無効。速度ベクトルは `v ← v·exp(−dt/CRASH_SLIDE_TAU)`、ヨーは `yawRate = side·CRASH_SPIN_RATE·exp(−t_w/CRASH_SPIN_TAU)`（`t_w` はクラッシュからの経過）で θ を回す。壁・一般車との押し出しは継続（ダメージ・接触イベント・ニアミスなし）。一般車は時間関数のまま走り続ける。
- 演出: TimeFx のスロー（6.10）、接触点に火花 60 粒＋破片（濃色の小箱 16 個、重力・地面で停止）、シェイク +0.9（6.3）、画面フラッシュ白 80 ms、SE（7.2）。`CRASH_BANNER_DELAY` 後に `CRASH!`。
- **被弾（HP 1）の演出**: ボンネット付近から白煙（`DamageSmoke`、`#e8e8e8` α0.45、12/s、寿命 0.8 s、上昇 1.2 m/s、ゲーム時間で更新、retry で消去）、`DAMAGE!` ポップアップ、HP ゲージ点滅と赤ビネット（9.2）、シェイク +0.5、SE。

### 11.2 コースジャンプ（`physics/track/JumpProfile.ts` / `gameplay/Airborne.ts`、`config/jump.ts`）
**形状（見た目と判定の共通関数、JumpProfile）**
- 斜路: `[s − rampLength, s]` で路面高さ `rampHeight = lipHeight·(s' − (s − rampLength))/rampLength`（全幅、迂回不可）。プレイヤー・一般車・ゴーストの描画 y に加算する（平面物理は斜路を感じない）。
- 段差（`drop > 0`）: `deckOffset(s') = −drop`（`s' ∈ [s, s + JUMP_DROP_FLAT]`）、その後 `drop / JUMP_DROP_RECOVER_GRADE` m かけて線形に 0 へ戻す（見た目の勾配 ≤ 5%）。デッキ・橋脚・一般車の y に反映。lap コースでは使わない（2.8-7）。

**踏切**（1.4 ステップ 5）
```
地上 かつ JumpProfile.lipCrossed(sU_prev, sU) ≥ 0（掃引判定＝取りこぼしなし）:
  vT = v·t(s)（進行方向成分）
  vT ≥ JUMP_MIN_SPEED なら: airborne = true; h = lipHeight; vy = vT·sin(angle); airTime = 0; takeoff(vy) 発行
  （未満なら斜路を下りるだけ。見た目のみ）
```
**空中（毎ステップ）**
```
vy −= JUMP_GRAVITY·dt;  h += vy·dt;  airTime += dt
着地: h ≤ deckOffset(s) → 着地処理（下記）
stepCar の空中モード（mods.airborne = true）:
  速度ベクトルの向きは変えない（横グリップなし）。駆動・ブレーキ・ブースト加速なし。v −= AIR_DRAG·v²·dt のみ
  ヨー: yawRate += (steer·AIR_YAW_MAX − yawRate)·(1 − exp(−AIR_YAW_RESPONSE·dt)); θ += yawRate·dt   // 姿勢をわずかに直せるだけ
  ドリフト: 新規開始不可。継続中は φ を回さず driftTime も止める（MT チャージ停止、段階は保持）。空中でボタンを離すと
            その場で release → MT 発動（加速は速度ベクトル方向）
  gripBlend・後退ロジックは凍結
```
**着地**
```
landSev = clamp01(−vy / LAND_FULL_VY)
β = wrapPi(atan2(vx, vz) − θ)（車体と進行方向のずれ）;  τ = wrapPi(atan2(vx, vz) − ψ(s))（進行方向とコースのずれ）
clean = !drifting かつ abs(β) ≤ LAND_CLEAN_SLIP かつ abs(τ) ≤ LAND_CLEAN_TRACK
clean            : boost.apply('land')（NICE LANDING!、3.7）
!clean かつ !drifting: v ×= 1 − LAND_ROUGH_LOSS·clamp01((abs(β) − LAND_CLEAN_SLIP)/30°); gripBlend = 0（3.3 の復帰処理で速さを保って向きを揃える）
drifting         : そのままドリフト継続（ボーナス・ペナルティなし）
airborne = false; h = 0; vy = 0; land(landSev, clean) 発行
```
**飛距離の目安**（既定値 angle 12°・lipHeight 0.9 m・g 18 m/s²、drop 0）

| 踏切速度 | 最高点 h | 滞空 | 飛距離 |
|---|---|---|---|
| 30 m/s | 2.0 m | 0.82 s | 24 m |
| 46 m/s（V_REF） | 3.4 m | 1.15 s | 53 m |
| 64 m/s（ゲート直後） | 5.8 m | 1.54 s | 99 m（drop 1.5 で 105 m） |

**空中での他システムの扱い**

| システム | 空中の扱い |
|---|---|
| 壁（2.9） | `fence` または `h ≤ PARAPET_CLEAR` なら通常判定。それ以外は判定しない（高欄の上を越える）→ 中心が壁線を越えたら `courseOut('jump')`（11.3） |
| 一般車接触（4.5） | `h > TRAFFIC_HEIGHT[type]` の車とは判定しない（飛び越え）。低い位置なら平面のまま当たる |
| ニアミス（4.4） | 平面のまま判定。未接触で真上を飛び越えると gap < 0 → `close` |
| ゲート（5.1） | `h > GATE_MAX_H` では発動しない（ゲートは踏切の 40 m 以上手前に置く、2.8-7） |
| ウォール・ニアピン（11.5） | 対象外（active は fail ではなく終了判定へ） |
| CP・ゴール（5.2） | 平面の sU のまま（空中通過でも有効） |
| ゴースト（5.5） | 描画 y（`h` 込み）を記録、flags bit5 |
| Autopilot（5.8） | 踏切 60 m 手前から真っすぐ。空中は入力を無視 |

**演出**
- 車体: 描画 y に `rampHeight + deckOffset + h`。ピッチは踏切で `−angle`、空中は `−atan2(vy, v)·JUMP_PITCH_GAIN` へ追従（ノーズ上げ→下げ）。着地でサスを `landSev` に比例して沈める（0.15 s）。
- カメラ: 空中のみ y 追従を `JUMP_CAM_Y_RATE` に下げて浮遊感を出し、FOV +3。着地でシェイク（6.3）、clean なら FOV キック `land`。
- 火花: 着地で 4 輪接地点から `20 + 40·landSev` 粒（衝突火花色、6.6）。clean は足元に青いリング（ドリフト段階アップと同型）。
- 一般車: 斜路区間では y に `rampHeight` を加え、リップ後は各車の速度で同じ放物線式を見た目だけ適用（判定は平面のまま）。
- コース表示（`JumpRampView`）: 斜路は黄黒シェブロン、リップ縁に白ライン、踏切の 200 m / 100 m 手前に路面ペイント `JUMP` と頭上看板（`fence: false` は赤地 `NO FENCE`）。着地帯（V_REF での着地点 ±25 m）に緑の帯。段差は着地側デッキ側面に黄黒縞。

| パラメータ（`config/jump.ts`） | 値 |
|---|---|
| `JUMP_RAMP_LENGTH` / `JUMP_LIP_HEIGHT` / `JUMP_ANGLE` | 24 m / 0.9 m / 12° |
| `JUMP_GRAVITY` | 18 m/s²（アーケード向けに重め） |
| `JUMP_MIN_SPEED` | 10 m/s |
| `JUMP_DROP_MAX` / `JUMP_DROP_FLAT` / `JUMP_DROP_RECOVER_GRADE` | 3 m / 120 m / 0.05 |
| `JUMP_CLEAR_AFTER` / `JUMP_GATE_LEAD` | 110 m / 40 m（2.8-7） |
| `AIR_YAW_MAX` / `AIR_YAW_RESPONSE` | 0.35 rad/s / 4 1/s |
| `PARAPET_CLEAR` | 1.15 m（パラペット天端＋レール） |
| `TRAFFIC_HEIGHT`（sedan/van/truck/bosozoku） | 1.4 / 1.9 / 3.2 / 1.3 m |
| `GATE_MAX_H` | 0.5 m |
| `LAND_FULL_VY` | 16 m/s |
| `LAND_CLEAN_SLIP` / `LAND_CLEAN_TRACK` | 8° / 10° |
| `LAND_ROUGH_LOSS` | 0.15 |
| `JUMP_PITCH_GAIN` / `JUMP_CAM_Y_RATE` | 0.7 / 4 1/s |

### 11.3 コースアウト（`gameplay/CourseOut.ts`、`physics/WallCollision.ts` 改修）
**3 種類**（1.4 ステップ 7 で判定。成立したら `run.outcome = 'courseOut'`、`run.endTime = t`）

| kind | 条件 | 事前に分かる手がかり |
|---|---|---|
| `edge` 危険区間からの転落 | `HazardDef` の側で、地上かつ **車体中心** が路肩端（その側の壁線）を越えた | 赤白ポール・点滅標識・赤白ゼブラ（下記） |
| `jump` 高欄越え | `fence: false` のジャンプで空中・壁無効（`h > PARAPET_CLEAR`）の間に中心が壁線を越えた | 踏切手前の `NO FENCE` 看板 |
| `breach` ガードレール突破 | 地上で壁衝突 `impact ≥ WALL_BREACH_IMPACT` かつ `speed ≥ WALL_BREACH_MIN_SPEED`（2.9） | 全区間共通。極端な角度・速度のみ |

- 危険区間で車体の一部がはみ出す（中心は路面上）のはセーフ。押し戻しは無い（壁が無い）ので、そのまま戻れば走行継続。
- 突破の目安: 50 m/s なら壁に対し約 37°、60 m/s で約 30°、75 m/s で約 24° 以上の角度で突っ込んだとき。通常のライン取りの失敗（≤ 20°）やヘアピンのオーバーラン（減速済み）では起きない。
- lil-gui「コースアウト無効」: `edge` / `jump` は壁があるものとして扱い、`breach` も無効。

**危険区間（`HazardDef`）**
- 意味づけ: 工事中でガードレールが撤去された仮設区間。配置ルールは 2.8-8（カーブのアウト側・見通しのある場所・1 コース 2 か所まで）。
- 判定: `Track.hasWall(s, side)` が false の側は `collideWalls` しない。ウォール・ニアピンの対象外。一般車は通常どおり（車線内を走るので落ちない）。
- 見た目（`HazardView`）: 区間のパラペットとレールを撤去しデッキ端を露出（端から下が見える）。端に高さ 1.0 m の赤白ポール（デリニエータ）を 5 m ごと（InstancedMesh、衝突なし）、路肩に赤白ゼブラ、区間の 150 m / 60 m 手前にアンバー点滅（2 Hz）の矢印付き標識（`⚠ ガードレールなし` / `DANGER`）、端に工事用コーン（任意）。

**コースアウト演出（見た目のみ。WRECKED 中に再生）**
- 落下: 発生時の平面速度で外へ流れ（τ 2 s で減衰）、`y` は重力 18 m/s² で落下、外側へ 120°/s のロールと 60°/s のノーズダウン。`y < 0` か 1.6 s で砂煙を出して車体を隠す。
- breach: 壁衝突 SE（sev 1）＋火花 80 粒＋パラペットの破片 8 個を飛ばしてから落下。
- カメラ: 発生位置で追従を止め、車を注視したまま 1.2 s。シェイク（6.3）。TimeFx のスロー（6.10）。
- `COURSE_OUT_BANNER_DELAY` 後に `COURSE OUT!`。

### 11.4 暴走族（レア遭遇イベント、`gameplay/Bosozoku.ts`、`config/bosozoku.ts`）
**出現抽選と配置**（`generateTraffic` の直後に実行。結果は `TrafficCarDef[]` に追加される）
```
rng     = mulberry32((trafficSeed ^ BOSO_SALT) >>> 0)          // 一般車の配置とは別ストリーム
mode    = URL ?bosozoku=1|snake|trio → 'on'、?bosozoku=0 → 'off'、省略 → 'auto'
appear  = mode == 'on' || (mode == 'auto' && course.bosozoku != null && rng() < BOSO_CHANCE)
pattern = URL で指定されていればそれ、なければ rng() < BOSO_TRIO_RATIO ? 'trio' : 'snake'
band    = 隣接 2 車線 [k, k+1]、k = floor(rng()·(N − 1))（4 車線なら 0〜2）
v       = U(BOSO_SPEED)、freq = U(BOSO_FREQ)、phase0 = U(0, 2π)
sMeet   = U(course.bosozoku.sRange)（'on' でデータが無ければ [startS + 400, goal − 300]）
t_meet  = (sMeet − startS) / V_REF;  s0 = sMeet − v·t_meet（lap は巡回）
snake: 1 台。trio: 縦列 3 台、s0_k = s0 − k·BOSO_TRIO_SPACING、phase_k = phase0 − k·BOSO_TRIO_PHASE（k = 0..2）
```
- 乱数は appear の判定に関係なく常に同じ順で引く（出現有無で後続の値がずれない）。同じシード・同じコース・同じ mode → 同じ結果。通常プレイは `R` のたびに新シード（4.2）なので抽選もやり直し。`?seed=N` なら毎回同じ。
- `RaceSimOptions.bosozoku` の既定は `'off'`（既存のテスト結果を変えない）。`Game` は URL に従って `'auto'` / `'on'` / `'off'` を渡す。

**動き（キネマティック、前提 3）**
```
s_j(t) = s0_j + v·t（lap は mod L）
d_j(t) = dMid + BOSO_AMP·sin(2π·freq·t + phase_j),  dMid = (laneCenter(k) + laneCenter(k+1)) / 2
heading = ψ(s_j) + atan2(dd/dt, v)
押され量は 4.3 と同じ（bump・自車線への復帰）
```
- 速さは一般車（18〜30 m/s）より速く、プレイヤーの巡航（≈ 46〜50 m/s）より遅い。スタート直後は前方で蛇行しながら遠ざかり、`t_meet` 前後に追いつく「追走→すり抜け」の流れになる。ヘアピン等でプレイヤーが遅くなると抜き返されることもある（NearMiss の状態機械が再アームする）。
- 蛇行の振れ幅 `BOSO_AMP` は帯の 2 車線内に収まり、**帯の外の車線は常に空く**（回避ルートが必ずある）。横速度は最大 約 3.5 m/s（向きの振れ ≈ 5°）。

**一般車との整合**（生成時検証、4.2 の後に決定論的に実施）
1. 帯の 2 車線上（車線変更で出入りする車を含む）で、`t ∈ [0, t_meet + BOSO_CLEAR_AFTER]` のいずれかの時刻に暴走族と `abs(Δs) < BOSO_CLEAR` になる一般車を削除（「暴走族が一般車を蹴散らした後の空いた 2 車線」になる）。それ以降の重なりは許容（プレイヤーの後方で見えにくい）。
2. 4.2 の検証 2（全車線の壁）を、暴走族を帯の 2 車線の占有として再実行。削除対象は一般車のみ。

**接触・ニアミス**
- 接触: 本接触（impact ≥ `CONTACT_SPEED`）で `BOSO_DAMAGE`（= 2、即クラッシュ。11.1）。押し出し・反発は 4.5 と同じ。
- ニアミス: `NearMissTracker` で暴走族だけ閾値 `BOSO_NEAR_GAP` を使い、成立したら tier `'boso'`（`close` / `near` の区別なし）。`boost.apply('boso', mult)`（3.7、コンボ倍率あり）、ドリフト中なら `miniTurbo.addCharge(BOSO_DRIFT_CHARGE)`、`nearMiss(tier:'boso')` 発行。trio なら最大 3 回（連続でコンボが伸びる）。

**演出**
- 車体（`proceduralBosozoku`、セダン派生）: 車高を下げ、大型リアウイング・斜め上に伸びる 2 本出しマフラー・フロントスポイラー。塗装は深紫・黒メタリック・金（プレイヤーの赤は使わない）。床下に加算合成のネオン（車ごとにマゼンタ / シアン / ライム、5×2.4 m の板）。四隅のハザード（アンバー）を `BOSO_BLINK_HZ` で点滅、ヘッドライトはパッシング風に明滅。専用プール（最大 3 台、InstancedMesh、+4 draw calls 以内）。
- HUD / 音: 初めて前方 `BOSO_WARN_DIST` 以内に入ったとき（GO 時点で範囲内なら GO の直後）`bosozoku(spotted)` → `⚠ BOSOZOKU!`（9.2）と警告チャイム。排気ループ・ホーンのメロディ（7.2）。ニアミス成立で特大ポップアップ（9.3）と FOV キック `boso`。
- 統計: `run.bosozokuMet`（出現した）、`run.bosozokuNearMiss`。
- Autopilot: 帯の 2 車線を、暴走族の `Δs ∈ [−AP_SIDE_CLEAR, AP_AVOID_DIST + 40]` の間は占有とみなす（5.8）→ 空いている車線で安全に抜く。

| パラメータ（`config/bosozoku.ts`） | 値 |
|---|---|
| `BOSO_CHANCE` | 0.09（8〜10% の範囲で調整） |
| `BOSO_SALT` | 0x6b05 |
| `BOSO_TRIO_RATIO` | 0.4 |
| `BOSO_SPEED` | [34, 38] m/s |
| `BOSO_AMP` / `BOSO_FREQ` | 1.6 m / [0.25, 0.35] Hz |
| `BOSO_TRIO_SPACING` / `BOSO_TRIO_PHASE` | 11 m / 0.9 rad |
| `BOSO_CLEAR` / `BOSO_CLEAR_AFTER` | 40 m / 8 s |
| `BOSO_NEAR_GAP` | 1.5 m（通常の 1.2 m より甘い） |
| `BOSO_DRIFT_CHARGE` | 0.8 |
| `BOSO_WARN_DIST` | 350 m |
| `BOSO_BLINK_HZ` | 2.5 Hz |

### 11.5 ヘアピン＆ウォール・ニアピン
**ヘアピン・急コーナー**
- 定義: `R ≤ HAIRPIN_MAX_RADIUS (75 m)` かつ `abs(angle) ≥ HAIRPIN_MIN_ANGLE (150°)` の arc。首都高 JCT の 180° ランプ相当。データ上は R55〜75（2.8-9）。
- 速度の目安（グリップ 16 m/s² / タイトドリフト 26 m/s²）: R55 → 29.7 / 37.8 m/s、R60 → 31.0 / 39.5、R65 → 32.2 / 41.1、R75 → 34.6 / 44.2。巡航 50 m/s からは必ず減速が要る → **ブレーキ＋タイトドリフト進入 → 出口で MT 解放 → 出口のイン側ゲート** が見せ場。
- シケイン: R80〜110・±35〜45° の逆向き arc を直線なしで連結（midtown #2-3、skyline #12-13）。
- 配置: midtown に R60 ×2（8.3）、skyline に JCT R65 ×1（8.4）。bayside には入れない（入門）。
- 見た目（`HairpinSigns`）: 200 m 手前に頭上看板 `HAIRPIN` ＋推奨速度（グリップ限界の km/h、`round(sqrt(GRIP_LAT_ACCEL·R)·3.6 / 5)·5`）。150 / 100 / 50 m 手前のアウト側にブレーキングボード（白地に黒数字）。R < 80 の区間は矢印板を 8 m ごと（通常 12 m）。ヘアピン内側の路肩に赤白縁石（見た目のみ）。バンクは `BANK_MAX` でクランプ。

**ウォール・ニアピン（壁スレスレ通過、`gameplay/WallPin.ts`）**
カーブのイン側・アウト側のガードレールに **接触せず** 一定距離ぎりぎりを走り抜けると報酬。
```
前提（毎ステップ、PLAYING・地上）:
  有効区間: abs(kappa(s)) ≥ 1 / PIN_MAX_RADIUS（カーブのみ。直線の壁沿い張り付きは対象外）
  各側の余白（壁がある側のみ。危険区間の側は対象外）:
    gapR = wallRight(s) − (d + e_d);  gapL = (d − e_d) − wallLeft(s)       // e_d は 2.9 の車体半幅（ドリフト角を反映）
  g = 小さい方、side = その側、inOut = その側がカーブのイン側なら 'in' / アウト側なら 'out'
状態 idle:     有効区間 かつ g ≤ PIN_GAP かつ v ≥ PIN_MIN_SPEED → active（len = 0, minGap = g, side 固定）、wallPin(start)
状態 active:   len += v_track·dt;  minGap = min(minGap, g)
               その側の壁に接触（pen > 0 / scraping / wall contact）→ wallPin(fail)、cooldown へ（報酬なし）
               g > PIN_GAP + PIN_HYST / 有効区間を出た / v < PIN_MIN_SPEED / 空中になった → 終了判定:
                 len ≥ PIN_MIN_LEN なら award:
                   tier    = minGap ≤ PIN_RAZOR_GAP ? 'razor' : 'near'
                   lenMult = 1 + PIN_LEN_BONUS·clamp01((len − PIN_MIN_LEN) / PIN_LEN_FULL)
                   combo   = ニアミスと共通（4.4 の combo / lastNearMiss を更新）
                   mult    = min(NEAR_MISS_COMBO_MAX_MULT, comboMult·lenMult)
                   boost.apply(tier == 'razor' ? 'razor' : 'pin', mult)
                   drifting なら miniTurbo.addCharge(PIN_DRIFT_CHARGE·lenMult)
                   wallPin(award, tier, side, inOut, len) 発行
                 cooldown へ
状態 cooldown: g > PIN_REARM_GAP になったら idle
```
- e_d にドリフト角が入るので、ドリフトでイン側のガードレールを舐める「インベタ」も、立ち上がりでアウトの壁ぎりぎりまで使うラインも対象。触れたら無効（擦り＝減速＋報酬なし）なのでリスクとリターンが釣り合う。
- 目安: R100 のカーブで余白 0.4 m を 30 m（50 m/s で 0.6 s）維持 → `NEAR PIN!`（lenMult 1.13）。余白 0.15 m で 60 m → `RAZOR PIN!!`（lenMult 1.38）。
- HUD: active 中は壁側の画面端に余白ゲージと距離（9.2）、award でポップアップ（9.3）。SE（7.2）。
- Autopilot は狙わない（車線中心）。

| パラメータ（`config/boost.ts` の `WALL_PIN`） | 値 |
|---|---|
| `PIN_GAP` / `PIN_HYST` / `PIN_RAZOR_GAP` | 0.6 m / 0.2 m / 0.2 m |
| `PIN_REARM_GAP` | 1.5 m |
| `PIN_MIN_SPEED` | 30 m/s |
| `PIN_MAX_RADIUS` | 180 m |
| `PIN_MIN_LEN` / `PIN_LEN_FULL` / `PIN_LEN_BONUS` | 15 m / 60 m / 0.5 |
| `PIN_DRIFT_CHARGE` | 0.3 |

### 11.6 状態遷移とリトライのまとめ
```
PLAYING ──HP 0──────────▶ WRECKED(crash) ──(R / Enter / タップ)──▶ READY（1.3 の即リトライ）
        ──コースアウト──▶ WRECKED(courseOut) ──(R / Enter / タップ)──▶ READY
        ──ゴール / DNF──▶ FINISH → RESULT（従来どおり）
```
- `WRECKED` に入る前後でも `R` は常に 1 フレーム以内に READY へ戻す（演出の途中でもスキップ）。
- `WRECKED` 中の固定ステップ: crash は 11.1 の滑走（物理継続）、courseOut は物理を止めて見た目の落下のみ。一般車は時間関数で走り続ける。
- `?bot=1`: ボットがクラッシュ／コースアウトした場合は 2.0 s 後に自動リトライ（デモが止まらないように）。

### 11.7 テスト（Vitest、10.5 の追加分）

| テスト | 主な確認内容 |
|---|---|
| `damage.test.ts` | sev 0.44 → 0 / 0.46 → 1、トラック 2・暴走族 2、i-frame 中は減らない、HP 0 で crash イベント 1 回、`nodamage` |
| `wreck.test.ts` | クラッシュ後に速度が単調減少し停止、スピンが減衰、決定論 |
| `jumpProfile.test.ts` | rampHeight・deckOffset の区分線形、`lipCrossed` の掃引（75 m/s でも取りこぼさない） |
| `airborne.test.ts` | 11.2 の飛距離表 ±3%、空中で速度ベクトルの向き不変・ステアは ±AIR_YAW_MAX 以内、clean 着地で `land` ブースト、斜め着地で速度低下＋gripBlend=0、空中は MT チャージ停止・ゲート不発、h > 車高で一般車と非接触 |
| `courseOut.test.ts`（＋ `wallCollision.test.ts` 更新） | 危険区間で中心が端を越えたら edge・越えなければ継続、fence なしジャンプで斜め踏切 → jump、fence ありなら壁で止まる、50 m/s・40° → breach、50 m/s・30° → 反射のみ |
| `wallPin.test.ts` | 余白 0.5 m を 20 m → near、0.15 m → razor、接触したら報酬なし、直線では不成立、cooldown と再アーム、コンボ共有 |
| `bosozoku.test.ts` | 同シード同結果、`BOSO_CHANCE` の出現率（固定の 10,000 シードで 9 ± 1%）、'on'/'off'/pattern 指定、蛇行が帯の 2 車線内・帯外が常に空く、整合検証で帯の一般車が消える、`'boso'` ニアミスでブースト、接触で即クラッシュ |
| `courses.test.ts` 更新 | MIN_RADIUS 50、2.8-7〜9 |
| E2E 更新 | 全コースでボット完走・ダメージ 0・コースアウト 0、暴走族 'on' でも完走（3 シード以上）、決定論 2 回一致 |

---

## 12. ゲームモード（`gameplay/GameMode.ts`、`config/mode.ts`）

| モード | 表示名 | ルール |
|---|---|---|
| `timeattack` | TIME ATTACK | HP 制なし。一般車・トラック・暴走族との接触は 4.5 の減速・押し出しのみ（HP 減少・`DAMAGE!`・`CRASH!` なし）。コースアウト（11.3）は有効。HUD の HP ゲージ・赤ビネット・ダメージ白煙は出さない |
| `survival` | SURVIVAL (HP) | 11.1 の HP 制（HP 2。普通車・バンの強接触で 1、トラック・暴走族で即クラッシュ）。従来ルール |

- 実装: `RaceSim.mode` が `survival` のときだけ 1.4 ステップ 10（ダメージ判定）を実行する。`Game.mode` を `loadCourse` / リトライ時に `RaceSim` へ反映。`?nodamage=1`（`Damage.disabled`）はモードと独立。
- 決定: 起動時は `?mode=`（有効値のみ、保存しない）→ 保存済み `mode`（5.6）→ `MODE.DEFAULT = 'survival'` の順。
- 記録（PB・CP スプリット・理論ベスト・ゴースト・メダル・プレイ回数）はコース × モードごとに独立（5.6）。HUD の PB・ゴースト・ゴースト差、FINISH / リザルトの NEW RECORD・PB 差は現在モードの記録と照合する。
- UI: コース選択上部のモードタブ（9.5）、HUD のモードバッジ（9.2）、リザルトのモードバッジ（9.4）。
- テスト: `gameMode.test.ts`（`?mode=` パース、TIME ATTACK でトラックに突っ込んでも HP・ダメージ 0 で走行継続、SURVIVAL はクラッシュ、モード切替が次ステップから有効、TIME ATTACK でもコースアウト有効）、`saveStore.test.ts`（モード別の独立保存・ゴースト、最後のモード、v1 → v2 移行とストレージ失敗時の継続、壊れた v2 records）。
