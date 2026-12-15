# HIGHWAY DRIFT ATTACK（仮称）実装タスク書（TASKS）

> 仕様は [SPEC.md](./SPEC.md) を正とする（v1.3。v1.1 の追加要素は SPEC 11章・本書 Phase 5、v1.3 の追加要素は SPEC 13〜16章・本書 Phase 6）。各タスクは 1〜4 ファイル程度で完結させ、完了条件を満たしたらチェックを入れる。
> 共通の確認コマンド: `npm run dev`（目視） / `npm test`（Vitest） / `npm run build`（型チェック＋ビルド）
> **すべてのタスクの完了条件に「`npm test` と `npm run build` がグリーン」を含む**（以下では省略）。
> `src/physics/`（`physics/track/` 含む）・`src/gameplay/` は Three.js 非依存。変更時は必ずテストを伴う。数値は `src/config/` に置く。

---

## Phase 0: 整理（パーキング要素の撤去とグリーン化）

- [x] **0-1 `CarPose` の切り離し**（SPEC 0.4）
  - 対象: `src/physics/math2d.ts`, `src/render/CarView.ts`, `src/camera/CameraRig.ts`, `src/core/Game.ts`
  - 実装: `Pose2 { x, z, heading }` を math2d に追加し、`ParkingJudge.CarPose` の参照をすべて置換。
  - 完了条件: `gameplay/ParkingJudge` を import しているのが `Game.ts` の判定処理だけになる。

- [x] **0-2 判定・停車確定・スコア・ドリフトフィニッシュの削除**
  - 対象: 削除 `gameplay/ParkingJudge.ts` `StopDetector.ts` `Scoring.ts` `DriftFinish.ts` `config/ranks.ts` `states/JudgeState.ts` `states/FailState.ts` `states/ResultState.ts` `ui/ResultScreen.ts`、`tests/parkingJudge` `scoring` `stopDetector` `driftFinish` `stage01`。改修 `core/Game.ts` `states/PlayingState.ts` `gameplay/RunSession.ts` `ui/Hud.ts` `ui/format.ts` `debug/DebugPanel.ts`
  - 実装: PLAYING は「物理＋静止障害物衝突＋経過時間」だけの自由走行。FSM は `ready → playing`、`R` 即リトライは維持。HUD から精度・DRIFT READY・ヒントを除去。
  - 完了条件: `?debug=1` で旧ステージを自由走行でき、`R` で即リセット。`grep -ri "judge\|scoring\|stopDetector\|driftFinish" src tests` が 0 件。

- [x] **0-3 旧ステージの駐車枠・ガイド表示の削除**
  - 対象: `stages/StageTypes.ts` `stages/stage01.ts` `render/StageBuilder.ts` `render/builders/Road.ts` `render/builders/CityLayout.ts`、削除 `render/builders/ParkingSpot.ts` `GuidePaint.ts`、`tests/cityLayout.test.ts`
  - 実装: `spot` `dummySpots` `guides` を型とデータから除去。旧ステージは「テストグラウンド」（道路＋街並み）として Phase 1-16 まで存続。
  - 完了条件: 画面に駐車枠・矢羽根が出ない。cityLayout テストは枠関連ケースを除いてグリーン。

- [x] **0-4 プロジェクト表記の更新**
  - 対象: `package.json`（name: `highway-drift-attack`）, `index.html`（title）, `README.md`（概要・起動方法を数行）
  - 完了条件: ブラウザタブに新タイトルが出る。

- [x] **0-5 （任意・要ユーザー確認）原本アセット `kenney_city-kit-commercial_2.1/` の扱い**
  - 対象: リポジトリ直下の原本フォルダ（実行時未使用）
  - 完了条件: ユーザーが「残す／削除」を決めた結果どおりになっている。確認が取れるまで何もしない。

---

## Phase 1: MVP（高架コース1本＋ビル群＋ドリフト＆ミニターボ＋ゴール＆即リトライ）

- [x] **1-1 Catmull-Rom スプライン**（SPEC 2.3）
  - 対象: `src/physics/track/CatmullRom.ts`（新規）, `src/config/track.ts`（新規）, `tests/catmullRom.test.ts`
  - 実装: centripetal 非一様 Hermite 形式、open（端点外挿）/ closed（巡回）、x・y・z 評価。
  - 完了条件: 制御点を通過する。`THREE.CatmullRomCurve3(points, closed, 'centripetal')` とテスト内で比較し、各区間 u=0,0.25,0.5,0.75 で誤差 < 1e-9。

- [x] **1-2 パスビルダー（タートル法）**（SPEC 2.2）
  - 対象: `src/physics/track/PathBuilder.ts`, `tests/pathBuilder.test.ts`
  - 実装: straight / arc（+右）／rise（smoothstep）→ 20 m 間隔の制御点、セグメント境界 s、lap の閉合検証。
  - 完了条件: R100・90° 右で終端が `(−100, 100)`・ψ=−90°。SPEC 8.3 の半周×2 で閉合誤差 < 0.01 m。セグメント長の合計が SPEC 8.1 の L と ±0.1 m。

- [x] **1-3 Track（弧長テーブル・路幅）**（SPEC 2.4, 2.6）
  - 対象: `src/physics/track/Track.ts`, `tests/track.test.ts`
  - 実装: 弧長再サンプル（SoA）、psi/kappa/grade/bank、`sampleAt` `toWorld` `wrapS` `deltaS` `laneCenter` `wallLeft/Right`（extraLanes）。
  - 完了条件: 隣接サンプル間距離が ds ±0.5%。右カーブで kappa<0、R120 区間で `1/abs(kappa)` ≈ 120 ±3%。`laneCenter(-1, N=3) = −7.2`。extraLanes の区分線形をテスト。

- [x] **1-4 射影と TrackTracker**（SPEC 2.5）
  - 対象: `src/physics/track/TrackTracker.ts`（Track.project を含む）, `tests/tracker.test.ts`
  - 実装: ヒント窓探索、(s, d, ψ_rel)、アンラップ `sU`。
  - 完了条件: `project(toWorld(s,d))` が d∈[−12,12] で (s,d) を 1e-3 m 以内で復元。closed コースで L を跨ぐと `sU` が単調増加。

- [x] **1-5 コース型とベイサイド・データ／妥当性テスト**（SPEC 2.1, 2.8, 8.2）
  - 対象: `src/courses/CourseTypes.ts` `bayside.ts` `index.ts`, `tests/courses.test.ts`
  - 実装: SPEC 8.2 の path・lanes・extraLanes・startS・goalS・checkpoints・medals（gates / traffic は空で可）。
  - 完了条件: SPEC 2.8 の 1〜6 を全コースに対して自動検証（以後コース追加時も同テストが走る）。

- [x] **1-6 車両物理の高速化とサイドブレーキ旋回の撤去**（SPEC 3.1〜3.3）
  - 対象: `src/physics/CarPhysics.ts`, `src/config/tuning.ts`, `src/core/Input.ts`, `tests/carPhysics.test.ts`
  - 実装: パラメータ表の差し替え、`GRIP_LAT_ACCEL` 上限、`OVERSPEED_DECEL`、`PhysicsMods`、`DriveInput.drift`（Space/Shift）、`addSpeed`。
  - 完了条件: 全開 10 s で定常速度 50.1 ±0.5 m/s。50 m/s 全開ステアの旋回半径 ≥ 150 m。`capBonus=0.2` で上限 62.4 まで伸び、解除後は 6 m/s² で戻る。旧サイドブレーキ系テストは削除済み。

- [x] **1-7 ボタン式ドリフト（横G指定型）**（SPEC 3.4, 3.5）
  - 対象: `src/physics/CarPhysics.ts`, `tests/drift.test.ts`
  - 実装: 開始（入力バッファ・デッドゾーン・最低速度）、維持（φ 回転・目標ドリフト角追従）、終了（release / cancel・`endDrift`）、復帰時の速さ保存、`pressAge`。
  - 完了条件: 50 m/s で内/中立/外ステアの旋回半径が SPEC 3.5 の表 ±5%。右ドリフトで slip<0。ボタンを離した前後で速さの低下 ≤ 2%。15 m/s 未満では開始しない。ステアなし押下ではドリフトしない。

- [x] **1-8 ガードレール判定**（SPEC 2.9）
  - 対象: `src/physics/WallCollision.ts`, `tests/wallCollision.test.ts`
  - 実装: e_d、押し戻し、反射・擦り・整列、scraping、sev による drift cancel、sprint 端部。
  - 完了条件: 50 m/s・10° 接触で速度 42 ±1.5 m/s・壁外に出ない。正面に近い角度でも速度 > 0。300 ステップ壁へ押し付けても `abs(d) + e_d ≤ wall`。

- [x] **1-9 ミニターボとブースト（MT ソースのみ）**（SPEC 3.6, 3.7）
  - 対象: `src/gameplay/MiniTurbo.ts` `Boost.ts`, `src/config/boost.ts`, `tests/miniTurbo.test.ts` `boost.test.ts`
  - 実装: チャージ式・段階・release で発動 / cancel で消失、合成ルール（max・上限 3 s）、env、mods。
  - 完了条件: SPEC 3.6 到達時間表 ±0.05 s。cancel で charge=0・発動なし。連続 apply でも remaining ≤ 3.0、capBonus は最大値を採用。

- [x] **1-10 高架デッキ描画と CourseBuilder**（SPEC 8.5 HighwayDeck, 6.9）
  - 対象: `src/render/CourseBuilder.ts`（新規）, `src/render/builders/HighwayDeck.ts`（新規）, `src/render/Renderer.ts`, `src/config/lighting.ts` `palette.ts`
  - 実装: 路面・区画線・パラペット＋レール・デッキ側面・スタート/ゴールライン、チャンク(200 m)マージ、フォグ/影範囲変更、`follow(x,y,z,heading)`。
  - 完了条件: `?debug=1` でベイサイド全線が途切れず描画、draw calls ≤ 80（ビル無し時）。

- [x] **1-11 高架周辺の街並み**（SPEC 8.5）
  - 対象: `src/render/builders/layoutUtils.ts`（CityLayout から汎用関数を移動）, `HighwayCityLayout.ts`（新規・純粋TS）, `CityModels.ts`, `HighwayProps.ts`（新規：橋脚・街灯）, `src/config/cityAssets.ts` `highwayCity.ts`, `tests/highwayCityLayout.test.ts`
  - 実装: 地上側道＋前列/後列/遠景、チャンク単位 bake、橋脚 32 m・街灯 36 m 交互。GLB 欠落時は既存フォールバック。
  - 完了条件: テストで「決定論」「ビル同士・回廊(16 m)と非重複」「チャンク番号が有効」。目視でビルの谷間を高架が抜ける絵になり 60 fps。

- [x] **1-12 ゲーム統合（コース走行）**（SPEC 1.1, 1.3, 1.4, 2.7, 6.8）
  - 対象: `src/core/Game.ts`, `src/states/PlayingState.ts` `ReadyState.ts`, `src/render/CarView.ts`, `src/camera/CameraRig.ts`
  - 実装: コース読込、固定ステップ順序（traffic/nearMiss/gates はまだ無し）、描画ポーズの y・ピッチ・バンク・ホップ、カメラ y 追従と路面クリアランス、即リトライ項目。
  - 完了条件: ベイサイドをスタートから走り、ドリフト→ミニターボ発動を体感できる。`R` で 1 フレーム内に READY（カメラのワープ補間なし）。

- [x] **1-13 計測・状態遷移**（SPEC 1.2, 2.10, 5.2, 5.7）
  - 対象: `src/gameplay/Timing.ts` `RunSession.ts`, `src/states/FinishState.ts` `ResultState.ts`（新規）, `tests/timing.test.ts`
  - 実装: ゴール交差のサブステップ補間、ms 整数化、DNF、逆走判定、READY→PLAYING→FINISH→RESULT。
  - 完了条件: 既知の sU 列で交差時刻を 1e-6 s 精度で再現。ゴール後にタイマーが止まり 1.2 s で RESULT。

- [x] **1-14 HUD / リザルト MVP ＋ ミニターボ簡易表示**（SPEC 9.1〜9.4 の MVP 範囲）
  - 対象: `src/ui/Hud.ts` `ResultScreen.ts` `format.ts` `styles.css`, `src/render/CarView.ts`（簡易スパーク）
  - 実装: タイム（M:SS.cc 切り捨て）・速度・ブーストバー・MT 3 セグメントゲージ・進行度バー・カウントダウン・FINISH。リザルトはタイム＋セッション内ベスト差＋[R]/[Enter]。後輪付近に段階色の加算スプライト（Phase 3 で本実装に置換）。
  - 完了条件: 目視で段階色が青→橙→紫に変わり、ゲージと一致する。`format` の単体テスト（切り捨て・符号付き差分）。

- [x] **1-15 自動走行ボットと E2E**（SPEC 5.8, 10.5）
  - 対象: `src/gameplay/Autopilot.ts`, `src/config/autopilot.ts`, `tests/autopilot.test.ts` `e2e.bayside.test.ts` `determinism.test.ts`
  - 実装: 曲率先読み速度・FF＋P 制御ステア（トラフィック回避はオプション引数）。FINISH の減速走行に接続。
  - 完了条件: Node 上でボットがベイサイドを 50 s 以内に完走、sev>0.5 の壁衝突 0 回。同一入力列 2 回で最終 CarState が完全一致。

- [x] **1-16 旧ステージ系の撤去とパラメータ整備**
  - 対象: 削除 `src/stages/*` `render/StageBuilder.ts` `render/builders/Road.ts` `CityLayout.ts` `tests/cityLayout.test.ts`、改修 `src/main.ts` `debug/DebugPanel.ts` `CLAUDE.md`（`?stage=N` → `?course=N`）
  - 実装: `?course=N`（`?stage=N` 互換）、lil-gui を 走行/グリップ/ドリフト/ミニターボ/ブースト/壁 の各グループへ差し替え。
  - 完了条件: `grep -r "stages/\|StageDef" src tests` が 0 件。デバッグパネルの値変更が即時反映。

---

## Phase 2: コアの面白さ（一般車・ニアミス・ゲート・チェックポイント差分）

- [x] **2-1 EventBus**（SPEC 1.5）
  - 対象: `src/core/EventBus.ts`（新規）, `src/core/Game.ts` ほか発行元
  - 完了条件: countdown / driftStart / driftLevel / driftEnd / boost / contact(wall) / scrape / goal / wrongWay / retry が発行され、`?debug=1` でログ確認できる。

- [x] **2-2 トラフィック生成**（SPEC 4.2）
  - 対象: `src/gameplay/Traffic.ts`（generateTraffic）, `src/config/traffic.ts`, `tests/traffic.test.ts`
  - 完了条件: 同シードで完全一致。t∈[0,timeLimit] で同一車線の車間 ≥ 28 m、全車線同時封鎖なし、スタート安全域に侵入なし、無効な車線変更が取り消される。

- [x] **2-3 TrafficSim（位置・車線変更・押され量）**（SPEC 4.3）
  - 対象: `src/gameplay/Traffic.ts`（TrafficSim）, `tests/trafficSim.test.ts`
  - 完了条件: `s(t)=s0+v·t` を検証、lap で mod L、bump が τ 0.6 s で減衰し横は ±1.0 m 以内、`nearby` が範囲内の車だけ返す、reset で初期状態に戻る。

- [x] **2-4 一般車の表示**（SPEC 4.1）
  - 対象: `src/render/TrafficView.ts`（新規）, `src/render/car/proceduralCar.ts`（バン派生）, `proceduralTruck.ts`（新規）, `src/config/palette.ts`
  - 実装: プール割当て（表示範囲 −80〜+450 m）、y/バンク追従、ウインカー点滅。
  - 完了条件: 目視で 3 車種が車線上を走り、車線変更前にウインカーが光る。60 fps 維持。

- [x] **2-5 一般車との接触**（SPEC 4.5）
  - 対象: `src/physics/Collision.ts`, `src/states/PlayingState.ts`, `tests/trafficCollision.test.ts`, `tests/collision.test.ts`（更新）
  - 完了条件: 50 vs 24 m/s 追突でプレイヤー 35.4 ±1 m/s・相手 bump 14 m/s。分離が保証され、無視時間中に罰が重複しない。横擦りの前後速度損失 < 1.5 m/s。sev≥0.35 でドリフト cancel。

- [x] **2-6 ニアミス**（SPEC 4.4）
  - 対象: `src/gameplay/NearMiss.ts`, `src/gameplay/Boost.ts`（nearMiss）, `tests/nearMiss.test.ts`
  - 実装: 車ごとの状態機械（初見で後方・並走の車は判定対象外）。接触は `collideCarMoving` の `touch` コールバック（罰なしの軽接触も含む）で無効化。`RaceSim` ステップ 10、`nearMiss` イベント発行。パラメータは `config/boost.ts` の `NEAR_MISS`。
  - 完了条件: 隙間 0.8 m→near、0.4 m→close、2 m→なし、接触あり→なし、低速→なし。抜き返しで判定なし、再アーム、コンボ倍率、ドリフト中のチャージ加算をテスト。

- [x] **2-7 加速ゲート**（SPEC 5.1）
  - 対象: `src/gameplay/Gates.ts`, `src/render/builders/GateView.ts`（新規）, `tests/gates.test.ts`
  - 実装: 判定はステップの掃引区間 (sU_prev, sU] とパッドの重なり（速度によらず取りこぼしなし）。表示は加算合成の矢羽根パッド（前方へ流れる）＋ネオンアーチ、通過で白フラッシュ→以後減光、retry で復帰。
  - 完了条件: パッド内通過で 1 回だけ発動、隣の車線では不発、75 m/s でも取りこぼさない。目視で路面矢羽根＋アーチが光る。

- [x] **2-8 チェックポイント差分と PB 保存（最小）**（SPEC 5.2, 5.3, 5.6）
  - 対象: `src/gameplay/Timing.ts`, `src/save/SaveStore.ts`（新規・bestMs と bestSplitsMs のみ）, `tests/timing.test.ts` `saveStore.test.ts`
  - 実装: `Timing.setReference(PB スプリット ms)` で各通過イベントに delta（ms 整数差）。`Game` のセッション内ベストを `SaveStore`（localStorage `hda.v1.save`）に置換。未知フィールドは保持して書き戻す。
  - 完了条件: 順序どおりの CP のみ有効、差分の四捨五入と符号、PB 更新時のみ保存、ストレージ例外・JSON 破損でもクラッシュしない（スタブ注入テスト）。

- [x] **2-9 HUD 拡張（差分・ポップアップ・逆走・PB）**（SPEC 9.2, 9.3）
  - 対象: `src/ui/Hud.ts` `Popups.ts`（新規） `ResultScreen.ts`（スプリット表） `styles.css`
  - 実装: EventBus 購読（checkpoint → 区間差分、nearMiss / boost → ポップアップ）。表示時間は `config/race.ts` `CP_DELTA_SHOW`・`config/hud.ts`。
  - 完了条件: CP 通過で緑/赤差分が 2.5 s 表示、NEAR MISS ×n / MT 名 / BOOST! が最大 3 段で積まれる、WRONG WAY 表示。

- [x] **2-10 ベイサイド完成データと E2E**（SPEC 8.2）
  - 対象: `src/courses/bayside.ts`, `tests/e2e.bayside.test.ts`
  - 実装: gates・traffic を投入、ボットのトラフィック回避を有効化（`?bot=1` も回避付き）。回避ボットに並走車ブロック・最小車間・追従・速度比例の横ゲインを追加（SPEC 5.8 に追記）。
  - 結果: 既定シードで 64.8 s・一般車接触 0・壁接触 0、ランダム 10 シードでも接触 0（65〜74 s）。**「≤ 55 s」は SPEC 8.2（グリップのみのボットは無車両で 64.9 s）と矛盾するため、E2E は ≤ 70 s（既定シード）/ < 80 s（10 シード）で検証**。目視の手応え（35〜42 s 想定も旧値。現メダルは gold 52 s）は要プレイテスト。
  - 完了条件: ボット完走 ≤ 55 s・一般車接触 ≤ 3 回。目視で一般車をかわしながら 35〜42 s で走れる手応え。

---

## Phase 3: スピード演出＆サウンド

- [x] **3-1 カメラシェイク**（SPEC 6.3） — 対象: `src/camera/Shake.ts` `CameraRig.ts`, `src/config/fx.ts`。完了条件: 接触・擦過・ゲートで揺れ、retry で 0。
- [x] **3-2 FOV・ドリー・キック**（SPEC 6.1, 6.2） — 対象: `CameraRig.ts`, `config/camera.ts`。完了条件: ゲート通過で FOV が最大 +10 程度跳ねて 0.35 s で戻り、≤ 92 に収まる。
- [x] **3-3 パーティクル基盤**（SPEC 6.6 共通） — 対象: `src/render/fx/Particles.ts`。完了条件: 768 粒で 60 fps、ゲーム時間更新、retry で全消去、毎フレームのアロケーションなし。
- [x] **3-4 ドリフト火花（段階色・バースト）＋ホップ**（SPEC 6.6, 6.8） — 対象: `fx/DriftSparks.ts`, `CarView.ts`（1-14 の簡易表示を置換）。完了条件: Lv0 粉塵→青→橙→紫、段階アップでバースト＋リング。
- [x] **3-5 衝突火花**（SPEC 6.6） — 対象: `fx/ContactSparks.ts`。完了条件: 一般車接触点で 30 粒、壁擦り中に継続発生。
- [x] **3-6 アフターファイア**（SPEC 6.5） — 対象: `fx/Afterfire.ts`, `render/car/CarMesh.ts` `proceduralCar.ts`（exhausts 追加）。完了条件: ブースト中に青い炎が env に応じて伸縮、発動時に 3 連ポップ。
- [x] **3-7 スピードライン**（SPEC 6.4） — 対象: `fx/SpeedLines.ts`, `Renderer.ts`。完了条件: 47 m/s 未満で非表示、ブースト時に集中線が強まる、描画コスト 1 パス。
- [x] **3-8 （任意）スモーク・スキッドマーク**（SPEC 6.7） — 対象: `fx/Smoke.ts` `SkidMarks.ts`。完了条件: ドリフト中のみ発生、retry で消去。
- [x] **3-9 オーディオ基盤・エンジン・風・ターボ**（SPEC 7.1, 7.2） — 対象: `src/audio/AudioEngine.ts` `EngineSound.ts` `LoopSounds.ts`, `config/audio.ts`。完了条件: 初回キーで鳴り始め、仮想6速のシフト感、retry でループ音が 30 ms で消える。
- [x] **3-10 ドリフト系 SE**（SPEC 7.2） — 対象: `audio/LoopSounds.ts` `Sfx.ts`。完了条件: スキール・チャージ音・段階アップ音・MT 炸裂・ゲート音・ドリフト消失音がイベントどおり鳴る。
- [x] **3-11 その他 SE**（SPEC 7.2） — 対象: `audio/Sfx.ts`。完了条件: ニアミス（パン・コンボで音程上昇）、CP（速/遅で上昇/下降）、カウントダウン、接触、擦過、ゴール、逆走。同時発音上限と 0.08 s まとめが効く。
- [x] **3-12 HUD・沿道の演出仕上げ**（SPEC 9.2, 8.5） — 対象: `ui/styles.css` `Hud.ts`, `builders/HighwayDeck.ts`（カーブ矢印板・CP ガントリー発光）。完了条件: 速度計の発光、ゲージフラッシュ、矢印板が R<160 区間に並ぶ。

---

## Phase 4: やり込み＆ポリッシュ

- [x] **4-1 ゴースト記録・再生（ロジック）**（SPEC 5.5） — 対象: `src/gameplay/Ghost.ts`, `tests/ghost.test.ts`。完了条件: encode/decode 往復一致、補間（最短角）、`timeAt(sU)` が単調化済みデータで正しい。
- [x] **4-2 ゴースト表示・ライブ差分・保存**（SPEC 5.5, 9.2） — 対象: `src/render/GhostView.ts`, `Game.ts`, `SaveStore.ts`, `Hud.ts`。完了条件: PB 更新でゴースト保存、次走から半透明車が走り `GHOST ±x.xx` が出る、`G` / `?ghost=0` で切替。
- [x] **4-3 SaveStore 完全版**（SPEC 5.6） — 対象: `src/save/SaveStore.ts`, `tests/saveStore.test.ts`。完了条件: 設定・メダル・プレイ回数・理論ベスト用区間ベスト、courseVersion 不一致で PB/ゴースト破棄。
- [x] **4-4 ミッドタウン・ループ（v2：ヘアピン×2）**（SPEC 8.3） — 対象: `src/courses/midtown.ts`, `tests/e2e.midtown.test.ts`。完了条件: courses テスト通過（閉合・MIN_RADIUS 50・2.8-9 のヘアピン規則。**5-1 が前提**）、lap の L 跨ぎでゴール・トラフィック巡回、ボット完走 ≤ 64 s（暫定。実測で SPEC 8.3 と合わせて更新）。`jumps` / `hazards` / `bosozoku` は 5-6 / 5-8 / 5-12 の完了後に 5-15 で投入（それまでは空）。
- [x] **4-5 スカイライン・ジャンクション（v2：JCT ヘアピン＋段差ジャンプ）**（SPEC 8.4） — 対象: `src/courses/skyline.ts`, `tests/e2e.skyline.test.ts`。完了条件: 4 車線・合流 2 箇所（右合流はヘアピン出口）・起伏が正しく描画、courses テスト通過（**5-1 が前提**）、ボット完走 ≤ 72 s（暫定）。`jumps` / `hazards` / `bosozoku` は 4-4 と同様に後から投入。
- [x] **4-6 タイトル・コース選択・ポーズ**（SPEC 1.2, 9.5） — 対象: `src/states/TitleState.ts` `CourseSelectState.ts` `PausedState.ts`, `src/ui/TitleScreen.ts` `CourseSelect.ts` `PauseMenu.ts`。完了条件: 背景デモ走行、PB・メダル表示、Esc でポーズ（timeScale 0）。
- [x] **4-7 リザルト詳細**（SPEC 9.4） — 対象: `src/ui/ResultScreen.ts`, `RunSession.ts`。完了条件: スプリット表・理論ベスト・メダル・統計（最高速/ドリフト/MT 段階別/ニアミス/ゲート/接触）。Phase 5 実装済みなら v1.1 の統計行（ジャンプ・ニアピン・暴走族・残り HP）も表示。
- [x] **4-8 lil-gui チューニングパネル完全版**（SPEC 9.6） — 対象: `src/debug/DebugPanel.ts`。完了条件: 全グループ、s テレポート、一般車停止、接触無効、TUNING の JSON 出力。（v1.1 のグループ・ツールは Phase 5 の各タスクで追加する）
- [x] **4-9 設定**（SPEC 5.6） — 対象: `src/ui/`（設定画面）, `SaveStore.ts`, 各演出。完了条件: 音量・シェイク・FOV 演出・スピードラインの ON/OFF が保存・即時反映。
- [ ] **4-10 （任意）追加要素** — ロケットスタート、同梱スタッフゴースト、ベイサイドの海辺景観・防音壁、夕景テーマ、一般車の合流、ゲームパッド。各々 1 タスクに分けてから着手。
- [ ] **4-11 パフォーマンス**（SPEC 10.4） — 対象: `CourseBuilder.ts` `CityModels.ts` `TrafficView.ts` ほか。完了条件: 全コースで draw calls ≤ 250・三角形 ≤ 1.2M・60 fps、バンドル < 400 KB gzip。
  - 進捗（2026-12-12）: フォグカリング・メニュー中のコース先読みを実装。実測（1920×1080、各コース 6 地点、影パス込み）: draw calls 最大 209 ✓、バンドル 234 KB gzip ✓、三角形 最大 約 2.0M ✗（bayside 序盤・skyline 序盤。ほぼ全量が近景のビル GLB＝1 棟 1〜5k 三角形）、60 fps は実 GPU で未計測。残り: ビルの LOD（遠景を low-detail モデルへ）か中距離列の間引き・影なし化のどちらで詰めるか要判断。
- [ ] **4-12 プレイテスト調整とメダル確定・デプロイ** — 対象: `src/config/*`, `src/courses/*`（medals）。完了条件: 各コースの想定タイム帯（SPEC 8.1）に収まる、メダル時間確定、`npm run build` の成果物を公開先にデプロイ（公開先はユーザー確認）。

---

## Phase 5: スリル拡張（v1.1：耐久・ジャンプ・コースアウト・暴走族・ヘアピン＆ニアピン）

> 仕様は SPEC 11章（＋ 1.2〜1.5, 2.1, 2.8, 2.9, 3.7, 8.2〜8.4, 9.2〜9.6 の v1.1 追記）。Phase 2 完了が前提。演出系（5-5, 5-7, 5-9, 5-11, 5-13）はパーティクル基盤 3-3・オーディオ基盤 3-9 があればそれを使い、未完なら HUD・ポップアップ・カメラだけ先に入れて SE・粒子は Phase 3 側で追加してよい。
> ロジック系タスクは必ず `RaceSim`（1.4 の処理順）経由で E2E・決定論テストが通ること。既存コース・既存テストの結果を変えない（暴走族は `RaceSimOptions.bosozoku` 既定 `'off'`）。

### 5A 基盤

- [x] **5-1 コース型の拡張と妥当性ルール**（SPEC 2.1, 2.4, 2.8-1/7/8/9）
  - 対象: `src/courses/CourseTypes.ts`, `src/config/track.ts`, `tests/courses.test.ts`
  - 実装: `JumpDef` `HazardDef` `BosozokuDef` と `CourseDef.jumps / hazards / bosozoku`。`MIN_RADIUS` 60→50、`HAIRPIN_MAX_RADIUS` `HAIRPIN_MIN_ANGLE`。2.8-7〜9 の検証（データが空のコースでは自明に通る）。
  - 完了条件: 既存 bayside がそのまま通る。違反データ（曲線上のジャンプ、インの危険区間、R50 のヘアピン、ヘアピン直前の急カーブ）を与えたテストで各ルールが落ちる。

- [x] **5-2 RunSession の終了理由と WRECKED 状態**（SPEC 1.2, 1.3, 1.4 末尾, 3.8, 5.2, 11.6）
  - 対象: `src/gameplay/RunSession.ts` `RaceSim.ts`, `src/states/WreckedState.ts`（新規）, `src/core/Game.ts`
  - 実装: `outcome` / `endTime`、outcome 確定ステップで計測停止して以降の処理を省略、PlayingState → WRECKED 遷移、WRECKED での R / Enter 即リトライ、記録を保存しない。この時点ではデバッグ用に `?debug=1` の「強制クラッシュ」ボタンで確認する。
  - 完了条件: 単体テストで outcome 確定後に timing が進まない・`endTime` が確定ステップの t。目視で強制クラッシュ → WRECKED → R で 1 フレーム内に READY。

- [x] **5-3 タップでリトライ**（SPEC 3.8 WRECKED, 11.6）
  - 対象: `src/core/TouchRouter.ts`, `src/ui/TouchControls.ts`, `src/states/WreckedState.ts`
  - 実装: WRECKED 中はドライブ用パッドを隠し、WRECKED 入り後に押下した指の pointerup（`WRECK_TAP_GUARD` 経過後）で retry。マウスクリックも同様。
  - 完了条件: スマホ実機 or `?touch=1` で、DRIFT を押したままクラッシュ → 指を離してもリトライしない → 改めてタップでリトライ。

### 5B 耐久（HP）とクラッシュ

- [x] **5-4 ダメージ判定とクラッシュ後の滑走**（SPEC 11.1）
  - 対象: `src/gameplay/Damage.ts` `Wreck.ts`（新規）, `src/config/damage.ts`（新規）, `tests/damage.test.ts` `wreck.test.ts`, `src/gameplay/RaceSim.ts`
  - 実装: 本接触 BoxHit から dmg（DAMAGE_SEV・車種・i-frame）、HP 0 で `crash`、`Wreck.step`（減速・スピン・押し出し継続）、`damage` / `crash` イベント、`?nodamage=1`。
  - 完了条件: SPEC 11.7 の damage / wreck の各ケース。既存 E2E（bayside）がダメージ 0 で完走し結果不変。

- [x] **5-5 被弾・クラッシュの演出**（SPEC 6.3, 6.10, 7.2, 9.2, 9.3, 11.1）
  - 対象: `src/ui/Hud.ts` `Popups.ts` `styles.css`, `src/render/fx/DamageSmoke.ts` `WreckFx.ts`（新規）, `src/core/TimeFx.ts`, `src/audio/Sfx.ts`
  - 実装: HP ゲージ・赤ビネット・`DAMAGE!`、白煙、クラッシュの火花・破片・フラッシュ・スロー・シェイク、`CRASH!` バナー＋`[R] / タップでリトライ`、ダメージ／クラッシュ SE。
  - 完了条件: `?debug=1`（接触を起こしやすいよう一般車停止）で、普通車に追突 → HP 1 演出、もう一度 → CRASH!。トラック 1 回で CRASH!。横擦りではゲージが減らない。retry で煙・破片が消える。60 fps 維持。

### 5C ジャンプ

- [x] **5-6 ジャンプ形状と空中ロジック**（SPEC 11.2）
  - 対象: `src/physics/track/JumpProfile.ts`（新規）, `src/gameplay/Airborne.ts`（新規）, `src/physics/CarPhysics.ts`（空中モード）, `src/config/jump.ts`（新規）, `tests/jumpProfile.test.ts` `airborne.test.ts`
  - 実装: rampHeight / deckOffset / lipCrossed、踏切（掃引）・放物線・着地（clean / rough / drifting）、`PhysicsMods.airborne`、空中のドリフト凍結と空中 release、`takeoff` / `land`、`boost` の `land` ソース（`config/boost.ts`）。RaceSim のステップ 5 と、壁（高さ条件）・一般車（車高）・ゲート（GATE_MAX_H）・MT チャージ停止の連携。
  - 完了条件: SPEC 11.7 の jumpProfile / airborne の各ケース（飛距離表 ±3% を含む）。ジャンプ無しのコースでは全既存テストの結果が不変。

- [x] **5-7 ジャンプ台の表示と演出**（SPEC 11.2 演出, 6.2, 6.3, 7.2）
  - 対象: `src/render/builders/JumpRampView.ts`（新規）, `src/render/CarView.ts`（y・ピッチ・サス）, `src/camera/CameraRig.ts`, `src/render/TrafficView.ts`（見た目の跳ね）
  - 実装: 斜路（シェブロン・白リップ）・段差・`JUMP` ペイント・頭上看板（`NO FENCE`）・着地帯、車体の y/ピッチ、カメラの浮遊感と着地シェイク、着地火花・clean リング、踏切／着地 SE、一般車・ゴーストの見た目の跳ね。
  - 完了条件: `?debug=1` の s テレポートで仮のジャンプ（デバッグ用に bayside 最終直線へ一時追加、コミットしない）を跳び、46 m/s で約 53 m 飛ぶ・真っすぐ着地で `NICE LANDING!`・斜め着地で減速。一般車が斜路で跳ねて見える。
  - 実装メモ: 仮のジャンプはコースデータを編集せず `?debug=1&jump=S`（`&jumpfence=1` で fence あり）で起動時に追加する。段差（`drop > 0`）のデッキ・橋脚形状と着地側の黄黒縞は未実装（判定・車体/一般車の y は対応済み）→ drop を使う skyline 投入の 5-15 で `HighwayDeck` 改修として行う。fence なしジャンプで高欄を越えた場合は壁を無効化済み、`courseOut('jump')` 判定は 5-8。

### 5D コースアウト

- [x] **5-8 壁の突破・危険区間・コースアウト判定**（SPEC 2.9 v1.1, 11.3）
  - 対象: `src/physics/WallCollision.ts`, `src/physics/track/Track.ts`（`hasWall`）, `src/gameplay/CourseOut.ts`（新規）, `tests/wallCollision.test.ts` `courseOut.test.ts`
  - 実装: `WallHit.breach / gap`、危険区間の側の壁無効、空中の壁無効、edge / jump / breach の判定と `courseOut` イベント、RaceSim ステップ 6〜7、lil-gui「コースアウト無効」用フラグ。
  - 完了条件: SPEC 11.7 の courseOut のケース。既存の wallCollision テスト（50 m/s・10° で 42 m/s 等）が不変。bayside のボット E2E が breach 0。
  - 実装メモ: `collideWalls` の第 6 引数 `WallOptions`（sideWallsOff / breach / hazardsSolid、既定は全 off ＝従来どおり）。非計測（デモ・FINISH）と「コースアウト無効」では危険区間も壁あり・突破なし。確認用に `?debug=1&hazard=S`（80 m、`&hazardside=left`）で仮の危険区間を追加（コースデータは 5-15）。

- [x] **5-9 危険区間の表示とコースアウト演出**（SPEC 8.5 v1.1, 11.3）
  - 対象: `src/render/builders/HazardView.ts`（新規）, `src/render/builders/HighwayDeck.ts`（パラペット欠損）, `src/render/fx/WreckFx.ts`, `src/camera/CameraRig.ts`
  - 実装: パラペット撤去・赤白ポール・ゼブラ・点滅標識、落下（流れ・重力・ロール/ピッチ・砂煙）、breach の破片、カメラ停止＋注視、スロー、`COURSE OUT!` バナー、SE。
  - 完了条件: 目視で 150 m 手前から危険区間が分かる。はみ出して落下 → `COURSE OUT!` → タップ / R で即リトライ。ガードレールに 60 m/s・35° で突っ込むと突破して落ちる。描画コスト +3 draw calls 以内。
  - 実装メモ: `HazardView` はポール（InstancedMesh）・ゼブラ・標識（アトラス 1 枚、端部キャップ込み、全体を 2 Hz で明滅）の 3 draw calls。落下は `WreckFx.ts: CourseOutFall`（Game が凍結ポーズにオフセット加算）、砂煙は `FxLayer.dust`、カメラは `CameraRig.freeze()`（retry の snap で解除）。危険区間の側は街灯・矢印板も置かない。

### 5E ヘアピン＆ウォール・ニアピン

- [x] **5-10 ウォール・ニアピン（ロジック）**（SPEC 11.5）
  - 対象: `src/gameplay/WallPin.ts`（新規）, `src/gameplay/NearMiss.ts`（コンボ共有）, `src/config/boost.ts`（`WALL_PIN`・`pin` / `razor` ソース）, `tests/wallPin.test.ts`
  - 実装: idle / active / cooldown、カーブのみ・危険区間の側を除外・空中で終了、接触で fail、award（tier・lenMult・コンボ共有・MT チャージ）、`wallPin` イベント、RaceSim ステップ 14。
  - 完了条件: SPEC 11.7 の wallPin のケース。bayside のボット E2E の結果不変（ボットは壁から離れて走るので award 0 のはず）。
  - 実装メモ: コンボ共有は `NearMiss.comboHit(t)`（ニアミス側も同関数に置換）。統計 `run.wallPins`。余白はステップ 11 の再射影後の d から WallPin 内で計算（危険区間の側は ∞）。

- [x] **5-11 ニアピンの HUD・音とヘアピン装飾**（SPEC 9.2, 9.3, 7.2, 11.5）
  - 対象: `src/ui/Hud.ts` `Popups.ts` `styles.css`, `src/audio/LoopSounds.ts` `Sfx.ts`, `src/render/builders/HairpinSigns.ts`（新規）
  - 実装: 壁側の余白ゲージと距離、`NEAR PIN!` / `RAZOR PIN!!`（IN/OUT 併記）、active 中のヒス音と award 音、ヘアピン予告看板（推奨速度）・ブレーキングボード・R<80 の矢印板 8 m・内側の縁石。
  - 完了条件: bayside の R90〜105 コーナーでインベタ／アウトぎりぎりを走ると成立し、擦ると成立しない。midtown（4-4 後）でヘアピンの 200 m 手前に看板、150/100/50 m にボードが見える。
  - 実装メモ: ポップアップは `NEAR PIN! 32m ×n` ＋小さく `IN`/`OUT`（`Popups.push` の sub）。`boost(pin/razor/boso)` は専用ポップアップがあるので汎用ラベルを出さない。award 音は「キン」＋ニアミスのディン（`wallPin.combo` をイベントに付加）。矢印板の 8 m 間隔は `HighwayDeck.buildCurveSigns`（`DECK.CHEVRON_TIGHT_R`）。

### 5F 暴走族

- [x] **5-12 暴走族の抽選・動き・整合・判定**（SPEC 4.1, 11.4）
  - 対象: `src/gameplay/Bosozoku.ts`（新規）, `src/gameplay/Traffic.ts`（weave・整合検証）, `src/gameplay/NearMiss.ts`（`'boso'` tier）, `src/config/bosozoku.ts`（新規）, `tests/bosozoku.test.ts`
  - 実装: 別ストリームの抽選（mode・pattern）、snake / trio の配置と `d(t)` の蛇行、帯の一般車の削除と壁検証の再実行、即クラッシュ（Damage と連携）、`boso` ブースト、`bosozoku` イベント、`RaceSimOptions.bosozoku`（既定 `'off'`）、URL `?bosozoku=0|1|snake|trio`（`src/main.ts`）。
  - 完了条件: SPEC 11.7 の bosozoku のケース。`'off'` で既存テストの結果が完全に不変。
  - 実装メモ: 暴走族は `TrafficCarDef`（`type: 'bosozoku'`・`weave`、`lane` = 帯の下側車線）として `TrafficSim` で評価。`planBosozoku`（抽選）→ `addBosozoku`（新配列を返す。キャッシュ済みスケジュールは変更しない）→ `revalidateWalls`（4.2 検証 2 のみ、暴走族は削除しない）。`?traffic=0` では出ない。`bosozoku(spawn)` は READY へのリトライ時、`spotted` は計測中の最初の接近時に発行。統計 `run.bosozokuMet / bosozokuSpotted / bosozokuNearMiss`。

- [x] **5-13 暴走族の見た目・音・警告**（SPEC 7.2, 9.2, 9.3, 11.4 演出）
  - 対象: `src/render/car/proceduralBosozoku.ts`（新規）, `src/render/TrafficView.ts`, `src/ui/Hud.ts` `Popups.ts`, `src/audio/Sfx.ts` `LoopSounds.ts`
  - 実装: 車体（ウイング・マフラー・塗装）・床下ネオン・ハザード点滅・パッシング、`⚠ BOSOZOKU!` 警告、`BOSOZOKU NEAR MISS!!` 特大ポップアップ、排気ループ・ホーン・警告チャイム、FOV キック。
  - 完了条件: `?bosozoku=trio&seed=1` で毎回同じ位置に 3 台編隊が蛇行し、すり抜けると特大ポップアップ＋強いブースト、当たると CRASH!。`?bosozoku=0` で出ない。draw calls +4 以内・60 fps。
  - 実装メモ: 専用プール `BosozokuPool`（body 頂点カラー1枚＋ネオン加算＋ハザード＋ヘッドライトの 4 draw calls、旧プレースホルダ batch は廃止）。見た目の数値は `BOSOZOKU_VIEW`、音は `LOOPS.BOSO_*` / `SFX_V11.BOSO_*`。ホーン間隔は `bosoHornGap(n)`（決定論、tests/audio.test.ts）。ブラウザでの 60 fps 実測は未確認。

### 5G 統合

- [x] **5-14 Autopilot と E2E・決定論の更新**（SPEC 5.8 v1.1, 10.5）
  - 対象: `src/gameplay/Autopilot.ts`, `src/config/autopilot.ts`（`AP_JUMP_ALIGN_DIST`）, `tests/e2e.*.test.ts` `determinism.test.ts`
  - 実装: 踏切前の直進、暴走族の帯の占有、`?bot=1` のクラッシュ／コースアウト時 2 s 後自動リトライ。
  - 完了条件: 全コースでボット完走・ダメージ 0・コースアウト 0・`outcome === 'goal'`。暴走族 `'on'` で各コース 3 シード以上完走。暴走族 ON・ジャンプありで同一入力 2 回が完全一致。
  - 実装メモ: `autopilot()` の最終引数に `JumpProfile`（`distToLip`）。暴走族は `autopilotCars` が帯の 2 車線に `boso: true` の項目を出し（Δs ∈ [−AP_SIDE_CLEAR, AP_AVOID_DIST + AP_BOSO_EXTRA]）、帯の車線は選ばない。帯の上からの退避（強制移動）は前方 `AP_AVOID_DIST` 空いた車線に限り（隣が帯なら 1 車線越え）、無ければ帯内で追従（遅い車線へ急に割り込んで追突した seed の対策）。危険区間も同じ扱いで、`AP_HAZARD_LEAD (150 m)` 手前から危険側の最外車線を使わない（外側車線でシケインに入ると 1〜3 m 膨らんで転落した seed の対策、`hazardLanes`）。自動リトライは既存の `RACE.BOT_WRECK_RETRY`。E2E の走行は `tests/bot.ts`（共通ヘルパ）。グリップのみのボットは平均速度が暴走族以下になりやすく、データどおりの `sRange` では会合しないことが多いので、追い抜きは `sRange` を手前に寄せたコース変種で検証（bayside・skyline で trio 3 台とも追い抜き）。確認: 3 コース × snake/trio × 20 シードで全走 goal・ダメージ 0。

- [x] **5-15 コースデータへの投入（midtown / skyline）**（SPEC 8.3, 8.4）
  - 対象: `src/courses/midtown.ts` `skyline.ts`, `tests/e2e.midtown.test.ts` `e2e.skyline.test.ts`
  - 前提: 4-4, 4-5, 5-6, 5-8, 5-12 完了。skyline の段差ジャンプ用に、5-7 で保留した drop のデッキ・橋脚形状（`HighwayDeck`）と着地側の黄黒縞もここで実装する。
  - 実装: SPEC 8.3 / 8.4 の `jumps` / `hazards` / `bosozoku` を投入。
  - 完了条件: courses テスト（2.8-7〜9）通過、E2E が 5-14 の条件で通る。目視で midtown のキッカー・危険区間、skyline のゲート → 段差ジャンプ → ゴールの流れが成立。
  - 実装メモ: データは SPEC 8.3 / 8.4 の値のまま（2.8-7〜9 を満たすことを courses テストで確認）。version は両コースとも 1 のまま（SPEC 8.4 の方針。旧 PB・ゴーストはジャンプ無しの記録として残る）。段差は `HighwayDeck.setDeckJumps(track, jumps)`（CourseBuilder が最初に呼ぶ）で Track ごとに登録し、`ringAt` が `deckOffset` だけ下げる → 路面・区画線・高欄・ゴールのガントリー／チェッカー・橋脚・街灯がまとめて追従。帯（ringRuns）は踏切位置で分割。段差面は `JumpRampView.stepFace`（下段デッキ下面〜上段路面の全幅＋上段高欄の端面、黄黒縞 `cautionStripeTexture`、+1 draw call）。着地帯の緑帯も下段に合わせる。テスト: `tests/deckDrop.test.ts`、E2E で midtown のキッカー clean 着地・skyline の段差ジャンプ（高欄越えの高さ・ゴール手前で着地）・両コースの危険区間で最外車線を走らないこと。ブラウザでの目視は未確認。

- [x] **5-16 デバッグパネル・統計**（SPEC 5.2 v1.1, 9.4, 9.6）
  - 対象: `src/debug/DebugPanel.ts`, `src/gameplay/RunSession.ts`, `src/ui/ResultScreen.ts`
  - 実装: lil-gui の 耐久・コースアウト / ジャンプ / 暴走族 / ニアピン グループ、`ダメージ無効` `コースアウト無効` `暴走族を今すぐ出す`、デバッグ表示（HP・h・vy・ニアピン状態・暴走族）、RunSession の v1.1 統計とリザルト行。
  - 完了条件: 各値の変更が即時反映。`暴走族を今すぐ出す` で 300 m 先に出現。リザルトに v1.1 の統計行が出る。
  - 実装メモ: グループ「耐久・コースアウト」（DAMAGE ＋ TUNING の WALL_BREACH_* をアクセサ経由で表示）・ジャンプ・暴走族・ニアピンは自動レンジ。`暴走族を今すぐ出す` は `RaceSim.spawnBosozokuNow`（同じシードで `'on'` を再抽選し、`placeBosozokuAhead` で先頭車を現在の sU + `BOSOZOKU.DEBUG_AHEAD (300 m)` に置いて帯の一般車を整理、時計・統計は継続、警告は再発火）。そのランだけ有効で、リトライ時に `restoreTraffic` で元のスケジュールへ戻す。デバッグ表示に 1 行追加（ニアピン状態・余白・距離、暴走族のパターン・帯・速度・会合点・spotted・ニアミス数、コースアウト有効/無効。HP・h・vy は既存行）。統計: `RunSession.razorPins`、`RunStats.thrill`（jumps / cleanLandings / maxAirTime / wallPins / razorPins / bosozokuMet / bosozokuNearMiss / hp、TIME ATTACK は hp = null）、リザルト 3 行目「ジャンプ n（NICE LANDING n）／ ニアピン n（RAZOR n）／ 暴走族 ×n ／ 残り HP n」（ジャンプは跳んだとき、暴走族は出現時、HP は SURVIVAL のみ）。

- [ ] **5-17 （任意・要ユーザー確認）ベイサイド v3 調整**（SPEC 8.2 末尾） — **見送り（ユーザー判断、2026-12-12）**: bayside は入門用として現行レイアウト・version のまま維持し、ジャンプ・危険区間は入れない。
  - 対象: `src/courses/bayside.ts`（`version 3`）, `tests/e2e.bayside.test.ts`
  - 完了条件: ユーザーが「採用／見送り」を決めた結果どおりになっている。採用時は高欄付きキッカーと危険区間を投入し、PB・ゴーストが破棄されること・E2E が通ることを確認。確認が取れるまで何もしない。

- [x] **5-18 プレイテスト調整**（SPEC 11 全般）
  - 対象: `src/config/damage.ts` `jump.ts` `bosozoku.ts` `boost.ts` `tuning.ts`（WALL_BREACH_*）
  - 完了条件: 「軽い擦りでダメージが入る」「通常の失敗で突破・転落する」「ニアピンが簡単すぎ／厳しすぎ」がないことを各コース 5 走以上で確認し、調整した値を SPEC の表へ反映。暴走族の出現率が 8〜10% に収まっている（10,000 シード）。
  - 実装メモ（2026-12-12）: 操作ミスを模したノイズ入り bot（ランダム舵 0.1〜0.35 を 0.3〜0.8 s、カーブで全開カウンター、巡航 50 m/s）で 3 コース × 10 シード × ノイズ 3 段階を自動走行して確認。**値の変更なし**（SPEC の表はそのまま）。
    - 壁突破 0 件。壁衝突の速度は中央値 4.5〜7 m/s、最大でも約 23 m/s で、突破条件（≥ 30 m/s かつ ≥ 48 m/s 走行）には届かない → 通常の失敗では突破しない。
    - 一般車との接触は中央値 sev 0.5〜0.75（ほぼドリフト中の追突）。軽い擦り（sev < 0.45）はダメージ 0 のまま。
    - コースアウトは危険区間で大きく滑ったときだけ（ミッドタウン s 767〜791 で 10 走中 3〜4、スカイライン s ≈ 2262 で 1〜2）。危険区間の意図どおりのリスクとして維持。
    - ニアピン: 外側車線中央での壁との隙間は約 2.2 m なので偶発的には成立しない（壁際を狙ったときだけ成立）。判定値は既存の wallPin 単体テストの値のまま。
    - 暴走族の出現率は `tests/bosozoku.test.ts`（10,000 シードで 9 ± 1 %）で確認済み。
    - ブラウザでの実プレイ（手触り・60 fps）は人手での確認を推奨。

---

## Phase 6: 大ジャンプ・PWA・オンライン（v1.3：ギャップジャンプ／インストール／ランキング／ルーム対戦）

> 仕様は SPEC 13〜16章（＋ 前提 6・7、0.2、1.2、1.3、1.5、2.1、2.8-10、5.8、9.4、9.6、10.1〜10.5 の v1.3 追記）。
> 推奨順: **6A → 6B → 6C → 6D**（6B は 6A と並行可。6C は 6B の版表示（6-10）を使う。6D は 6C の基盤（6-15〜6-17）が前提）。
> 共通の合格条件: 既存 423 件のテストが無変更でグリーン（ギャップ適用でデータが変わる midtown / skyline の E2E は 6-8 で 13.6 の条件に置き換え）。Firebase 未設定（`.env.local` なし）で `npm run dev` / `npm test` / `npm run build` が従来どおり動く。`src/physics/` `src/gameplay/` は online / pwa を import しない。
> **ユーザー決定（2026-12-12）**: 6-8 の改版（version 2・記録リセット）は採用、アイコンは仮案で確定、公開先は **Vercel**（Firebase は RTDB・匿名 Auth・ルールのみ、Hosting は使わない）、Firebase は `asia-southeast1`・Spark、App Check は初期リリース見送り、対戦記録もランキング送信、4 桁コード可、クイックマッチ（公開ルーム）を追加（6-29）。
> **ユーザー作業が必要なタスク**: 6-16（Firebase プロジェクト作成と `.env.local`）、6-19 / 6-30（ルールの投入）、6-14（Vercel プロジェクト作成と環境変数）、6-14 / 6-31（実機確認）。

### 6A ジャンプ刷新（道路ギャップ）

- [x] **6-1 ギャップの形状と JumpProfile 拡張**（SPEC 13.1, 13.2, 13.4, 2.1）
  - 対象: `src/courses/CourseTypes.ts`, `src/physics/track/JumpProfile.ts`, `src/config/jump.ts`（`GAP`）, `tests/jumpProfile.test.ts`
  - 実装: `JumpDef.kind / gap`、gap 型の既定値補完、`gapAt` / `gapEndCrossed`（掃引・lap 対応）、着地デッキの `deckOffset`、`vMin` / `vRec` の二分法（`gapSpec`）。
  - 完了条件: SPEC 13.9 の jumpProfile 追加ケース。13.2 の表を `flight()` で ±1%（空気抵抗なし）。kicker の既存ケースが不変。

- [x] **6-2 ギャップの判定（空中・コースアウト・エッジキャッチ・リスポーン）**（SPEC 13.3, 1.4, 1.5）
  - 対象: `src/gameplay/Airborne.ts` `CourseOut.ts` `RaceSim.ts` `RunSession.ts`, `src/core/EventBus.ts`（`gap` イベント・`courseOut` kind `'gap'`・`land.catch`）, `tests/gapJump.test.ts`（新規）
  - 実装: gap の踏切（低速でも空中へ）、地上でギャップに入ったら落下、ギャップ上の壁なし・側方／下方の `courseOut('gap')`、対岸の端の通過判定（clear / catch）、非計測時の静かなリスポーン、統計 `gapClears` / `maxJumpDist`。
  - 完了条件: SPEC 13.9 の gapJump の各ケース（表 ±3%・48 m/s で gap 40 を越える・30 m/s で落ちる・catch・斜め 3°・後退・リスポーン）。ギャップの無いコースで全 E2E・決定論の結果が不変。

- [x] **6-3 コース妥当性ルール 2.8-10**（SPEC 2.8-10）
  - 対象: `src/gameplay/CourseRules.ts`, `tests/courses.test.ts`
  - 実装: (a)〜(e) の検証。gap 型は 2.8-7 の代わりに 2.8-10 を適用（lap の drop 禁止を gap 型だけ解除）。
  - 完了条件: 既存 3 コースがそのまま通る。違反データ（長すぎ・短すぎ・曲線上・fence:true・CP / ゲートがギャップ近傍・暴走族 sRange と閉鎖窓の重なり・下がり区間に CP）でそれぞれ落ちる。

- [x] **6-4 一般車・暴走族の閉鎖区間**（SPEC 13.5）
  - 対象: `src/gameplay/Traffic.ts`（TrafficSim の active 判定）, `src/gameplay/Bosozoku.ts`（必要なら）, `tests/trafficSim.test.ts`
  - 実装: 閉鎖窓内の車を `nearby()` / `boxes()` から除外（時間関数・押され量は不変）。描画用に `isActive(i)` と窓端のスケール係数を公開。
  - 完了条件: SPEC 13.9 の trafficSim 追加ケース。ギャップ無しコースで全状態が従来と一致（決定論テスト不変）。

- [x] **6-5 Autopilot のギャップ対応**（SPEC 13.6, 5.8）
  - 対象: `src/gameplay/Autopilot.ts`, `src/config/autopilot.ts`（`AP_GAP_RUNUP` `AP_GAP_ALIGN_DIST`）, `tests/autopilot.test.ts`
  - 実装: リップ 250 m 手前から `AP_CRUISE`（非計測の 18 m/s も上書き）、120 m 手前から車線変更・退避禁止で `ψdes = 0`。
  - 完了条件: SPEC 13.9 の autopilot 追加ケース。`?debug=1&jumpgap=S` の仮ギャップ（6-6）で、bayside の最終直線をボットが 10 シード全部越える（着地余裕 ≥ 10 m）。

- [x] **6-6 ギャップの描画**（SPEC 13.7 描画, 13.5 見た目, 9.6 `?jumpgap`）
  - 対象: `src/render/builders/HighwayDeck.ts`（ギャップのリング除外・断面キャップ）, `src/render/builders/JumpRampView.ts`（ゼブラ・回転灯・端面の縞・着地誘導ライト・予告看板）, `src/render/builders/HighwayProps.ts`（橋台・橋脚／街灯の除外）, `src/render/TrafficView.ts`（閉鎖窓のスケールイン／アウト）, `src/main.ts`（`?jumpgap=S&gap=L`）
  - 実装: SPEC 13.7 の描画一式と、出口／入口ランプ・`本線通行止め` 看板（13.5）。デバッグ用の仮ギャップはコースデータを編集せず URL で追加。
  - 完了条件: `?debug=1&jumpgap=2360` で bayside 最終直線に途切れた高架が描かれ、手前の断面・ゼブラ・回転灯、対岸の縞・緑の誘導ライト、ギャップ越しの地上が見える。一般車が窓の手前で消え、先で現れる。draw calls +6 以内・60 fps。

- [x] **6-7 ギャップの演出・HUD・音**（SPEC 13.7 演出, 9.2, 9.3, 9.4）
  - 対象: `src/camera/CameraRig.ts`, `src/ui/Hud.ts` `Popups.ts` `ResultScreen.ts` `styles.css`, `src/audio/Sfx.ts` `LoopSounds.ts`, `src/render/fx/WreckFx.ts`, `src/debug/DebugPanel.ts`（「ギャップ」グループ）
  - 実装: 速度計の推奨速度マーカー（緑／橙／赤）、`GAP 50m AHEAD`、`GAP CLEAR! +23m` / `EDGE CATCH!`、カメラの引き・FOV、滞空の風切り・重い着地音、ギャップへの落下演出、リザルトのジャンプ行、lil-gui の `GAP` 値。
  - 完了条件: 仮ギャップで、全開で越える → `GAP CLEAR!`、減速して踏み切る → 落下して `COURSE OUT!` → R / タップで即リトライ、ぎりぎり → `EDGE CATCH!`。スローモーションが入らないこと。

- [x] **6-8 コースデータの改版 midtown v2 / skyline v2 と E2E**（SPEC 13.8, 13.6, 8.1）
  - 前提: 6-1〜6-7 完了。PB・ゴーストが破棄される改版だが **採用決定済み**（2026-12-12）。
  - 対象: `src/courses/midtown.ts` `skyline.ts`, `tests/e2e.midtown.test.ts` `e2e.skyline.test.ts` `determinism.test.ts`, `docs/SPEC.md`（8.1・8.3・8.4 の表を実測値で更新）
  - 実装: midtown の #9 を 90 m・ギャップ s 940 / 40 m・後半の CP / ゲート / 暴走族 sRange をずらす・version 2、skyline のギャップ s 2700 / 50 m・version 2。medals を実測で暫定更新。
  - 完了条件: courses テスト（2.8-1〜10）通過。E2E が 13.6 の合格条件（既定＋10 シード × 暴走族 off/on で goal・コースアウト 0・着地余裕 ≥ 10 m・踏切 |τ| ≤ 1°、midtown の RESULT 背景走行 2 周でリスポーンなし）で通る。`?bot=1` の目視で両コースのギャップを越えて完走。旧 version の PB・ゴーストが破棄されること（SaveStore の既存処理）を確認。

### 6B PWA（アプリインストール）

- [x] **6-9 （準備）`.gitignore` と環境変数の雛形** — 対象: `.gitignore`（`*.local`）, `.env.example`（SPEC 15.2 の変数を空で列挙）。完了条件: `.env.local` が git の追跡対象外、`.env.example` に説明コメント。

- [x] **6-10 バージョン情報と表示**（SPEC 14.8）
  - 対象: `vite.config.ts`（`define`）, `src/pwa/version.ts`（新規）, `src/ui/TitleScreen.ts` `SettingsMenu.ts`, `src/debug/DebugPanel.ts`, `tests/version.test.ts`
  - 完了条件: ビルド版でタイトル右下・設定に `v0.1.0 (a1b2c3d)`、dev では `dev`。git が無い環境でもビルドが通る（ビルド時刻にフォールバック）。

- [x] **6-11 manifest とアイコン（仮案デザインで確定）**（SPEC 14.3, 14.4）
  - 対象: `public/manifest.webmanifest`, `public/icons/*`, `scripts/gen-icons.mjs`, `package.json`（`icons` スクリプト・devDependency `sharp`）, `index.html`
  - 実装: SPEC 14.4 の方針でマスター SVG を作り、5 種の PNG を生成してコミット。index.html に manifest・icon・apple-touch-icon・status-bar-style・title を追加。
  - 完了条件: DevTools > Application > Manifest で警告 0・アイコン 3 種（maskable 含む）表示。maskable のプレビュー（円形切り抜き）で車が欠けない。

- [x] **6-12 Service Worker の生成・登録・更新フロー**（SPEC 14.5, 14.6）
  - 対象: `tools/vite-plugin-sw.ts`（新規）, `vite.config.ts`, `src/pwa/registerSW.ts` `UpdateFlow.ts`（新規）, `src/ui/UpdateToast.ts`（新規）, `src/main.ts`, `tests/precache.test.ts` `updateFlow.test.ts`
  - 実装: `buildPrecacheList` → `dist/sw.js`（install / activate / fetch / message）、PROD のみ登録・`?sw=0` で解除、`UpdateFlow`（プレイ中は保留）、更新トースト。
  - 完了条件: SPEC 14.9 の precache / updateFlow のケース。`npm run build && npm run preview` で SW が activated、DevTools の Offline でリロードして 3 コースが遊べる。ビルドを変えて再配信 → メニューでトースト → 更新で版表示が上がる。`npm run dev` では SW が登録されない。

- [x] **6-13 インストール導線**（SPEC 14.7）
  - 対象: `src/pwa/install.ts`（新規）, `src/ui/InstallGuide.ts`（新規）, `src/ui/TitleScreen.ts` `SettingsMenu.ts`, `src/ui/styles.css`, `tests/installMode.test.ts`
  - 実装: `installMode`、BIP の保持と `prompt()`、`appinstalled`、iOS の案内モーダル（図解 3 ステップ）、standalone での横画面ロック試行。
  - 完了条件: SPEC 14.9 の installMode の全ケース。PC Chrome でボタン → インストール → 別ウィンドウで起動し、ボタンが消える。
  - 実装メモ（2026-12-12）: 6-9〜6-13 実装。SW は `tools/precache.ts`（純粋：`buildPrecacheList`・`renderServiceWorker`）＋ `tools/vite-plugin-sw.ts`（`closeBundle` で dist を列挙）。キャッシュ名は `hda-precache-<BUILD_ID>-<一覧ハッシュ>`（同一コミットの再ビルドでも別名）、install 時は旧キャッシュから revision 一致分をコピーして models の再ダウンロードを避ける。node 側（vite.config.ts・tools）は `tsconfig.node.json` で型チェック（`npm run build` に追加）。グルーは `src/pwa/setup.ts`（`StateMachine.onEnter` で画面遷移を受ける）。iOS 案内の自動表示は TITLE 表示回数（`hda.v1.pwa.titleViews`）2 回目以降で 1 回。6-14 分のうち `vercel.json` と `VERCEL_GIT_COMMIT_SHA` 優先・README は先行して実装済み（残りは公開と実機確認）。ブラウザでの手動確認（DevTools・Offline・実機）はユーザー側で実施。

- [ ] **6-14 （ユーザー作業あり）Vercel への公開と実機確認**（SPEC 14.10） — 前提: ユーザーが Vercel プロジェクトを GitHub 連携で作成。対象: `vercel.json`（新規、SPEC 14.10 のヘッダ）, `vite.config.ts`（`VERCEL_GIT_COMMIT_SHA` を BUILD_ID に優先）, README（Vercel の設定・環境変数・Preview は `VITE_ONLINE=0`）。完了条件: Production URL で `sw.js`・`index.html` が `no-cache`、`assets/*` が immutable（DevTools の Network で確認）。Android 実機でインストール → 横画面の全画面起動、iOS 実機で「ホーム画面に追加」→ standalone 起動・セーフエリア OK、Lighthouse で「インストール可能」、更新の反映を実機で 1 回確認。4-12 の「公開先」はこれで確定扱い。
### 6C Firebase オンラインランキング

- [x] **6-15 オンライン基盤（Backend 抽象・Null / Memory・OnlineService）**（SPEC 15.1〜15.3）
  - 対象: `src/online/backend/Backend.ts` `NullBackend.ts` `MemoryBackend.ts`, `src/online/OnlineService.ts`（すべて新規）, `src/config/online.ts`（新規）, `src/main.ts`（`?online=0|mock`）, `tests/onlineService.test.ts`
  - 実装: `Result<T>` 型、env の読込と無効判定、状態遷移（disabled / connecting / online / offline / error）、タイムアウト・バックオフ・アイドル切断。Firebase はまだ入れない。
  - 完了条件: SPEC 15.10 の onlineService のケース。env なしで disabled・既存テスト無変更。`?online=mock` で status が online になる。

- [ ] **6-16 （ユーザー作業あり：Firebase プロジェクト）FirebaseBackend**（SPEC 15.1, 15.2, 15.3, 15.8）
  - 前提: ユーザーが Firebase プロジェクト（Spark、RTDB リージョン `asia-southeast1`、匿名認証を有効化）を作成し `.env.local` を用意。Hosting・Functions・App Check は使わない。
  - 対象: `package.json`（`firebase`）, `src/online/backend/FirebaseBackend.ts`（新規、firebase を import する唯一のファイル）
  - 実装: 動的 import、`initializeApp` / `signInAnonymously` / `getDatabase`、`.info/connected` と `serverTimeOffset`、Backend IF の全メソッド。App Check は初期化しない（将来の差し込み口としてコメントのみ、SPEC 15.8）。
  - 実装済み（2026-12-13）: `firebase` 追加、`FirebaseBackend.ts`（動的 import・匿名ログイン・`.info/connected` / `serverTimeOffset`・全メソッド・App Check はコメントのみ）。別チャンク化と初回バンドル +2.2 KB gzip（JS+CSS）はビルドで確認済み。**残り: ユーザーの Firebase プロジェクト作成・`.env.local`・実接続確認**。
  - 完了条件: `npm run build` で firebase が別チャンクになり、初回バンドルが従来比 +5 KB gzip 以内。実プロジェクトで接続 → online、DevTools Offline → offline → 復帰で online。未設定ビルドでは firebase チャンクが読み込まれない。

- [x] **6-17 プレイヤー名**（SPEC 15.4）
  - 対象: `src/online/PlayerName.ts`（新規）, `src/ui/NameDialog.ts`（新規）, `src/ui/SettingsMenu.ts`, `tests/playerName.test.ts`
  - 完了条件: SPEC 15.10 の playerName のケース。初回ダイアログ（公開の注記・スキップ可）、設定から変更（60 s のクールダウン）、タッチでソフトキーボードが出る。

- [x] **6-18 ランキングのロジック（対象判定・検証・送信キュー・順位）**（SPEC 15.5〜15.7）
  - 対象: `src/online/ranking/boardKey.ts` `eligibility.ts` `validate.ts` `submitQueue.ts` `Ranking.ts`（新規）, `src/core/Game.ts`（デバッグ使用フラグ `tuningDirty` 等の収集）, `tests/ranking.test.ts` `submitQueue.test.ts`
  - 完了条件: SPEC 15.10 の ranking / submitQueue のケース。MemoryBackend 上で「送信 → 上位取得 → 順位（上位外・同タイム）」が通る。

- [ ] **6-19 （ユーザー作業あり：投入）セキュリティルールとボード設定**（SPEC 15.8）
  - 対象: `database.rules.json` `firebase.json`（新規。`database.rules` の参照だけ、`firebase deploy --only database`）, `scripts/gen-online-config.mjs`（新規）, README（セットアップ・不正記録の削除手順）, 任意で `tests-rules/`（`npm run test:rules`、Emulator）
  - 実装済み（2026-12-13）: `database.rules.json`（SPEC 15.8、rooms は 6D で追加）、`firebase.json`、`scripts/gen-online-config.mjs`（`npm run online-config`、Vite の `runnerImport` で TS のコースデータを読む → `online-config.json`（.gitignore 済み））、README「オンライン機能のセットアップ」。ルールの挙動は `MemoryBackend` の `LB_RULES` で再現して `ranking.test.ts` で確認（遅い・他人の uid・未知の板／モード・15 s 以内・minMs 未満・削除が拒否、名前だけの更新は可）。`test:rules`（Emulator）は任意のため未実装。**残り: ユーザーによるルール・config の投入と実機での拒否確認**。
  - 完了条件: `gen-online-config` の出力がコースデータから算出した minMs / maxMs と一致（`ranking.test.ts` で確認）。開発用プロジェクトにルールと config を投入し、遅いタイム・他人の uid・未知の板・15 s 以内の連続更新・minMs 未満がすべて拒否され、名前だけの更新は通る（手動または test:rules）。

- [x] **6-20 ランキング UI**（SPEC 15.7, 9.4, 9.5）
  - 対象: `src/ui/RankingPanel.ts`（新規）, `src/ui/CourseSelect.ts` `ResultScreen.ts` `styles.css`, `src/states/CourseSelectState.ts` `ResultState.ts`
  - 実装: コース選択の 🏆 / L、リザルトの ONLINE 行と `[L]`、コース・モードのタブ、自分の行の強調、上位外の順位、各状態表示（読込中・オフライン・エラー・記録なし・名前未登録）。
  - 完了条件: `?online=mock` と実 Firebase の両方で、ゴール → リザルトに `#n` → `L` で一覧に自分が出る。オフラインでキャッシュ表示＋復帰で自動送信。タッチ操作で全機能が使える。オンライン無効時はボタン・行が出ない。

- [x] **6-21 ランキングの統合確認**（SPEC 15.3, 15.6）— 対象: 各所の微修正のみ。完了条件: 未設定・`?online=0`・オフライン・ルール拒否・ログイン失敗の 5 状況でゲームが止まらず、コンソールに未処理の rejection が出ない。ランキング対象外のパラメータ（`?seed` `?bot` 等）で送信されず理由が出る。
  - 実装メモ（2026-12-13）: 6-15〜6-21 のコード一式を実装（6-16 / 6-19 はユーザー作業待ちで未チェック）。`src/online/`: `backend/`（`Backend`・`NullBackend`・`MemoryBackend`（`LB_RULES` でルールを再現）・`FirebaseBackend`・`firebaseErrors`）、`env.ts`、`OnlineService.ts`、`OnlineStore.ts`（`hda.v1.online`）、`PlayerName.ts`、`ranking/`（`boardKey`・`eligibility`・`validate`・`submitQueue`・`Ranking`）、`mock.ts`、`setup.ts`（グルー）。UI は `ui/NameDialog.ts` `ui/RankingPanel.ts`、CourseSelect（🏆・[L]）、ResultScreen（ONLINE 行・[L]）、SettingsMenu（プレイヤー名 [N]）。`setup.ts` は main.ts から **オンライン有効時だけ動的 import**（無効ビルドの初回バンドル増は JS +1.5 KB / CSS +0.75 KB gzip）、mock・FirebaseBackend もそれぞれ別チャンク（firebase 68.7 KB gzip）。`Game` に `overlays`（モーダルのキー処理）・`online` フック・`lastRun`・`tuningDirty` / `debugToolsUsed` を追加、lil-gui の値変更で `tuningDirty`。`TouchControls` の touchmove 抑止から `.allow-scroll`（ランキング一覧）を除外。設計上の補足: サインイン済みで切断中（`offline`）の操作は SDK の自動再接続を待たず即 `offline` を返す／名前未登録の記録は pending に残し、登録後に送信／最初の対象ゴールで名前ダイアログを 1 回だけ自動表示（以後はランキング画面の登録ボタン、またはリザルトで [L]）。midtown の minMs は実距離 1862.76 m から 28657（SPEC 15.6 の表を更新）。テスト: `playerName` `ranking` `submitQueue` `onlineService`（計 63 件、全体 543 件グリーン）。ブラウザでの確認（`?online=mock`・実 Firebase・DevTools Offline・タッチ）はユーザー側で実施。

### 6D オンラインマルチプレイ（ルーム対戦）

- [x] **6-22 対戦の純粋ロジック**（SPEC 16.3, 16.5〜16.8）
  - 対象: `src/online/mp/RoomCode.ts` `StateCodec.ts` `RemoteInterpolator.ts` `RaceClock.ts` `Standings.ts`（新規）, `src/config/mp.ts`（新規）, `tests/roomCode.test.ts` `stateCodec.test.ts` `remoteInterp.test.ts` `raceClock.test.ts` `standings.test.ts`
  - 完了条件: SPEC 16.14 の該当ケース。Three.js・Firebase を import しない。

- [x] **6-23 ルーム管理とモック対戦相手**（SPEC 16.3, 16.4, 16.9, 16.10, 16.13）
  - 対象: `src/online/mp/Room.ts` `MpSession.ts`（新規）, `src/online/backend/MemoryBackend.ts`（遅延・ジッタ・ロス・時計ずれ）, `tests/room.test.ts`
  - 実装: 作成（コード確保）・参加（スロット transaction・互換チェック）・READY・START（seed / startAt）・results・終了判定・再戦・ロビーへ・退出・onDisconnect の付け替え・ホスト引継ぎ。`?online=mock&mockbots=N` のボット参加者（別 RaceSim＋Autopilot）。
  - 完了条件: SPEC 16.14 の room のケース（複数クライアントを 1 プロセスで）。

- [x] **6-24 ONLINE メニューとロビー**（SPEC 16.2, 1.2, 9.6 `?room`）
  - 対象: `src/states/OnlineMenuState.ts` `LobbyState.ts`（新規）, `src/ui/OnlineMenu.ts` `LobbyScreen.ts`（新規）, `src/ui/TitleScreen.ts`, `src/main.ts`（`?room=`）, `src/ui/styles.css`
  - 実装: メニュー 3 項目（クイックマッチ・部屋を作る（公開／非公開、既定 非公開）・コードで参加（テンキー））、参加エラーの各表示、ロビー（公開／非公開バッジ・コード・共有・参加者・ホスト設定・READY・START）、背景デモ。クイックマッチの中身は 6-29（この時点ではボタンのみ・無効表示）。
  - 完了条件: `?online=mock&mockbots=3` で作成 → ボット 3 人が入る → 設定変更が反映 → START。`?room=1234` で参加画面が開く。キーボード・タッチの両方で操作できる。

- [x] **6-25 同期スタートと MP クロック**（SPEC 16.4, 16.5, 1.3）
  - 対象: `src/core/Game.ts`（MP の固定ステップ数・timeScale 固定・pause / retry 無効・hidden で棄権）, `src/states/ReadyState.ts` `PlayingState.ts`, `src/gameplay/RaceSim.ts`（指定シードでの初期化を外から呼べるようにするだけ）, `tests/e2e.multiplayer.test.ts`
  - 完了条件: SPEC 16.14 の e2e.multiplayer（4 台が同じ交通で全員 goal）。mock で 2 タブ相当の時計ずれ ±60 ms でもカウントダウンが揃い、タブを 3 s 隠して戻ると追いつく・6 s で棄権。ソロのループと既存の決定論テストは不変。

- [x] **6-26 状態送受信とリモート車の描画**（SPEC 16.6, 16.7）
  - 対象: `src/online/mp/MpSession.ts`（送信 15 Hz・受信バッファ）, `src/render/RemoteCarView.ts` `NameTags.ts`（新規）, `src/render/car/proceduralCar.ts`（色・透過オプションの流用）, `src/core/Game.ts`
  - 完了条件: mock（遅延 80 ms・ジッタ 40 ms・ロス 2%）でボット 3 台がカクつかずに走り、ジャンプ・ギャップも滑らかに飛ぶ。自車と重なっても衝突せず半透明になる。ネームタグに順位と名前。draw calls +6 以内・60 fps。
  - 実装メモ（2026-12-13）: 6-22〜6-26 を実装。**純粋ロジック** `src/online/mp/`: `RoomCode`・`StateCodec`・`RemoteInterpolator`・`RaceClock`（`mpSteps`/`mpAlpha`/`countdownAt`/`HiddenRetire`）・`Standings`（順位＋終了判定 `raceOver`/`finalResults`）・`FrameSender`（送信周期・フレーム化、プレイヤーとボットで共用）、`config/mp.ts`。**ルーム** `Room.ts`（作成＝コード確保 transaction＋旧ルームの残骸を消すルート update、参加＝互換チェック＋スロット transaction、READY・START・racing/results・結果 1 回・ロビーへ・退出（最後の 1 人は closed）、onDisconnect は 3 パス（players/slots/state）を局面ごとに同じパスで付け替え、再接続で付け直し＋connected=true、ホスト引継ぎ transaction）。Backend に `cancelDisconnect` を追加（退出時に取消）。RTDB の整数キー配列化に備え `keyed()` で正規化。**MemoryBackend**: 同じ MemoryDb の全クライアントへ購読通知（従来は書いた本人のみ）、オフライン中は通知しない、遅延＋ジッタ（クライアント内の順序は保つ）、`state/` への書込ロス、`clockSkew` は serverNow() だけに効く（サーバ時刻・ルールは真の時刻）。`?online=mock` の遅延は 250 ms → 16.13 の 80±40 ms・ロス 2%・時計ずれ ±60 ms。**ボット** `MockBots.ts`（`&mockbots=N`、別クライアント＋RaceSim＋Autopilot、共有時計で走行・送信・結果、ロビー／結果では常に READY）。**セッション** `MpSession.ts`（Game の `MpRace`：共有時計・送信・受信バッファ・順位・結果送信・終了判定・非表示 5 s で棄権）、`MpViews.ts`＋`render/RemoteCarView.ts`（車体＋ホイールを頂点色で 1 メッシュに結合、テールランプ 1 メッシュ＝1 台 2 draw calls、ドリフト／ブースト光・クラッシュ煙はスプライトで必要時のみ）・`render/NameTags.ts`（DOM）。proceduralCar は改修せずジオメトリ関数を流用。**Game**: `MpRace`/`MpPlan` フック、PLAYING（MP）は `mpSteps` で壁時計追従・timeScale 1、R/G・ポーズ・ゴースト無効、Esc は 2 回押しで棄権（`hud.setNote` で確認表示）、hidden は MpSession へ、`startMpRace`/`endMpRace`/`mpLateStart`/`mpRetire`、`showCourse`（状態遷移なしでロビーのデモを切替）、`driveInput`。READY（MP）は `countdownAt` で startAt に GO、0.25 s（`MP_LATE_START`）超の遅れは `RaceSim.startClockAt` で時計を飛ばす（車はグリッド）。RaceSim は `setTrafficPlan(seed, bosozoku)`（暴走族モードも変更可に）と `startClockAt` を追加、ソロの resetRun もこれ経由（挙動同じ）。FINISH/WRECKED（MP）はリザルトへ行かず観戦（Esc 退出）、棄権は WRECKED に RETIRED 表示。**UI**: `OnlineMenu`（クイックマッチは無効表示、公開／非公開、テンキー）・`LobbyScreen`・`OnlineMenuState`/`LobbyState`（online チャンクから `fsm.add` で登録＝オフライン版の初回バンドルに入らない）・タイトルの「ONLINE 対戦 [N]」・`?room=NNNN`（初回 TITLE で ONLINE_MENU を開き参加）。共有は Web Share API／無ければ URL をコピー。**暫定**: 6-27 までは「全員終了（またはタイムアウト）＋自分の終了演出 2.5 s 後」にロビーへ直行（ホストが results → lobby）。PB・ゴースト保存はソロと同じ、オンラインランキング送信（mp: true）と対戦 HUD・リザルトは 6-27。SPEC にない補助値（`config/mp.ts`）: `MP_SMOOTH`（遅れて届いたフレームの位置ずれを 0.1 s で吸収）・`MP_EXTRAP_ACCEL_MAX`（外挿は直近 2 フレームの加速度で 2 次）・`MP_LATE_START`・`MP_END_SHOW_DELAY`・`MP_RETIRE_CONFIRM`・フェード系・`MOCK_BOT_JOIN_GAP`。送信フレームの `h` は「斜路・段差の見た目高さからの高さ」（受信側で surface(s) を足す）。テスト: `roomCode` `stateCodec` `remoteInterp` `raceClock` `standings` `room` `e2e.multiplayer`（計 43 件、全体 586 件グリーン）。16.13 の debug 表示（RTT 等）は未実装。ブラウザ確認はユーザー側で実施。

- [x] **6-27 対戦 HUD・リザルト・再戦**（SPEC 16.8, 16.9）
  - 対象: `src/ui/MpHud.ts` `MpResultScreen.ts`（新規）, `src/states/MpResultState.ts`（新規）, `src/ui/Hud.ts`（ゴースト差の位置を対戦時に差し替え）, 進行度バー
  - 完了条件: mock で順位表示が入れ替わり、他人のゴール・クラッシュのトースト、全員終了でリザルト（タイム差・状態）、再戦で新シードの 2 戦目、ロビーへ戻ってコース変更。自分の PB 保存・ランキング送信がソロと同じ規則で行われる。

- [x] **6-28 切断・ホスト離脱・異常系**（SPEC 16.10, 16.3 互換チェック, 14.6）
  - 対象: `src/online/mp/Room.ts` `MpSession.ts`, `src/ui/LobbyScreen.ts` `MpHud.ts` `MpResultScreen.ts`, `tests/room.test.ts`（追加）
  - 完了条件: mock で「ゲストの切断（ロビー／レース中）」「ホストの切断（ロビー／レース中／リザルト）」「自分の回線断 15 s」「protocol 不一致での参加」「満員・レース中への参加」がそれぞれ SPEC どおりに表示・遷移する。

- [x] **6-29 クイックマッチ（公開ルーム）**（SPEC 16.15, 16.2, 16.3, 16.13）
  - 対象: `src/online/mp/QuickMatch.ts` `LobbyIndex.ts`（新規）, `src/online/mp/Room.ts`（visibility・索引の登録／更新／削除をマルチパス更新で・ホストの onDisconnect・heartbeat・自動開始）, `src/online/backend/MemoryBackend.ts`（`mockrooms` / `mockjoin`）, `src/ui/OnlineMenu.ts` `LobbyScreen.ts`（クイックマッチ・公開／非公開の切替・探索中表示・自動開始タイマー）, `src/config/mp.ts`（`LOBBY_*` `QM_*` `PUBLIC_AUTOSTART*`）, `tests/quickMatch.test.ts` `lobbyIndex.test.ts`
  - 実装: 候補の取得と絞り込み（放置・満員・レース中・非公開・版違い・期限切れの除外、人数降順）、順に参加・失敗時は次へ、ジッタ後の再探索、公開ルームの作成と待機、待機中の再探索で 2 人以上の部屋へ移動、索引の不変条件（公開・待機中・1〜3 人）を崩すすべてのきっかけで削除、公開ルームの自動開始。
  - 完了条件: SPEC 16.14 の quickMatch / lobbyIndex のケース。`?online=mock&mockrooms=6` で正しい 1 部屋に自動参加、`mockrooms=0` で公開ルームを作って待機、`mockjoin=2` でボットが入って自動開始 → レース。満員・開始・非公開切替・ボットホスト切断・全員退出で `?debug=1` の索引ビューから消える。非公開ルームは索引に載らない。

- [x] **6-30 （ユーザー作業あり：投入）ルーム・公開索引のセキュリティルール**（SPEC 16.11）— 対象: `database.rules.json`、任意で `tests-rules/`。完了条件: 開発用プロジェクトで、5 人目のスロット確保・他人の state / results への書込・レース中の参加・範囲外の startAt・ホスト在席中の hostUid 変更が拒否され、正規の流れ（作成〜再戦〜退出・引継ぎ）は通る。`lobbies` は非公開・レース中・count 4 の登録が拒否され、参加者以外は「放置（60 s 超）または公開待機中でない」索引だけ削除できる。

  - 実装メモ（2026-12-13）: 6-27〜6-30 を実装（6-30 のルール **投入**（`firebase deploy --only database` または コンソールへの貼り付け）と開発用プロジェクトでの確認はユーザー作業）。**6-27**: `ui/MpHud.ts`（右上に `2nd / 4`＋ミニリスト（色・名前・`+42m`／ゴール済み `−1.77` or タイム・🏁💥⬇🏳⏱📶）、進行度バーに他人のマーカー、他人の終了トースト 1.5 s。`Hud.mpLayer` / `setProgressMarkers` を追加）、`MpSession` が HUD 行・トースト（`MpHudSink`）とリザルト集計 `summary()` を作る（純粋 TS）。`ui/MpResultScreen.ts`＋`states/MpResultState.ts`（`mpResult`、online チャンクで登録）: 順位・タイム・1 位差／到達距離・状態・NEW RECORD!・ONLINE 行。Enter で再戦 READY（ゲストはトグル、ホストは全員 READY なら即開始）、全員 READY で 3 s 後にホストが自動 START（`Room.autoStartLeft` / `hostTick`）、L でロビーへ（ホスト、ゲストは自動追従）、Esc 退出。PB・ゴースト保存は従来どおり `finishRun`、ランキングは自分のゴール時に `mp: true` で送信（`FinishedRun.mp`）。暫定の「ロビー直行」は廃止。**6-28**: ホスト引継ぎ後の新ホストが results 化・再戦・索引を担当、他人の切断は HUD 📶・トースト「切断」・リザルト「📶 切断」、自分の回線断は `Room.offlineSince` → ロビー／リザルトに「通信が切断されています」、自分の終了後 15 s 切れたままなら暫定リザルト（自分の行だけ、Enter / Esc で TITLE）。ルーム消失・席喪失は ONLINE_MENU に理由を表示（従来はログのみ）。`version` エラー時は SW の更新確認を起動（14.6 のトーストへ）。results の `timeMs: null` が RTDB で欠落して `undefined` になる不具合を読み込み時に正規化。**6-29**: `online/mp/LobbyIndex.ts`（索引の型・不変条件・候補選択 `pickLobbies`・削除可否）、`QuickMatch.ts`（`quickMatch`・`searchLobbies`・`joinBusierRoom`）、`Room`: 索引の購読・`syncLobby`（参加者が人数変化時、ホストは席数変化に追従）・START / 公開切替 / 設定 / ロビーへ をマルチパス更新で索引と同時に・ホストの索引 onDisconnect・heartbeat 20 s・公開ルームの自動開始（2 人以上全員 READY で 10 s、4 人で 5 s）・`requirePublic`（'notPublic'）。Backend の `QueryOpts` に `startAt` / `limitLast`、MemoryBackend にマルチパス update（キーにスラッシュ）とルールの `newRoot`。ONLINE_MENU のクイックマッチ有効化（探索中表示・キャンセル [Esc]）、ロビーに「対戦相手を探しています… n/4」「まもなく開始します… n」。ひとりで待つホストは 15 s ごとに 2 人以上の部屋を探して移動。mock: `MockBots` をホスト対応（heartbeat・自動開始・GO で racing・終了で results・再戦）、`&mockrooms=N`（`seedMockRooms`、SPEC 16.13 の補足）、`&mockjoin=N`（自分の公開ルームに 10 s 後から 3 s 間隔）、`?debug=1` の MP DEBUG パネル（索引ビュー・ボットを切断・自分の回線）。mock 系はプロダクションの online チャンクに入らないよう動的 import。**6-30**: `database.rules.json` に `rooms` / `lobbies` を追加。SPEC 16.11 からの変更（SPEC に反映済み）: ① `rooms/$code` の `.write`（空きコードへのルーム作成を 1 回の transaction で許可、旧ルームの残骸ごと置換）② players の `.validate` を newData 側のスロットで判定 ③ `slots/$i` に `isString`、players に name の長さ。クライアント側も合わせて、作成＝`rooms/{code}` 全体の transaction、レース中の onDisconnect は席の op を cancel（使用中スロットへの set はルールで拒否されるため）。`online/backend/roomRules.ts` の `ROOM_RULES` / `ONLINE_RULES` がルールの TS 版で、テストと `?online=mock` の仮想サーバが使う（`tests-rules/`（エミュレータ）は未作成）。テスト: `lobbyIndex` `quickMatch` `mpSession`（新規）・`room`（ルール付きで実行、再戦の自動開始・リザルト中のホスト離脱・回線断・notPublic を追加）。
- [ ] **6-31 （ユーザー作業あり：実機）実機対戦テストと調整**（SPEC 16.12, 16.14 手動）
  - 対象: `src/config/mp.ts`（`MP_INTERP_DELAY` `MP_EXTRAP_MAX` `MP_SEND_EVERY` など）
  - 完了条件: PC＋スマホ 2〜4 台・実 Firebase で 5 レース以上（うち 2 レース以上はクイックマッチで、2 台同時に押して同じ部屋に入る。Firebase コンソールで `/v1/lobbies` が開始・満員・切断で消えることを確認）。Fast 3G 相当でも相手の車が破綻しない（ワープ・逆走表示なし）、全員の画面で同じ一般車配置、切断・引継ぎが動作。調整した値を SPEC の表へ反映。1 レースあたりの通信量を Firebase コンソールで確認し 16.12 と比べる。

---

## Phase 7: 第 4 コース「峠ダウンヒル（夜）」（v1.6、[SPEC_TOUGE_COURSE.md](./SPEC_TOUGE_COURSE.md)）

- [x] **7-1 コースデータとコース単位のルール上書き**（SPEC_TOUGE_COURSE 1.4 / 2.2〜2.4）
  - 対象: `src/courses/moonridge.ts`（新規）・`index.ts`・`CourseTypes.ts`（`lanes: 2`・`track?`・`scenery.theme / env`）, `src/config/track.ts`（`trackConfigFor`）, `src/physics/track/Track.ts`・`src/gameplay/CourseRules.ts`（既定 cfg をコースから）, `tests/courses.test.ts` `e2e.moonridge.test.ts`
  - 完了条件: `validateCourse` 違反 0（既定ルールでは R45 等で失敗すること）、既存 3 コースの cfg が `TRACK` そのもの、ボットが一般車なし・あり（10 シード）で 90 s 未満・接触 0・ダメージ 0。
- [x] **7-2 夜の環境と疑似ヘッドライト**（3.5）— `src/config/environment.ts`, `src/render/Renderer.ts`（`setEnvironment`）, `src/render/fx/HeadlightPool.ts`, `src/core/Game.ts`。ライト・霧・影設定・トーンマッピングの種類は全コース同一（uniform のみ切替）。
- [x] **7-3 地形・沿道・森・夜空**（3.1〜3.4, 3.6）— `src/render/builders/TougeTerrainLayout.ts` `TougeTerrain.ts` `TougePropsLayout.ts` `TougeProps.ts` `TougeRoad.ts` `NightSky.ts`, `src/config/touge.ts` `tougeAssets.ts`, `CourseBuilder.ts`（テーマ分岐・`groundAt`）, `HairpinSigns.ts`（連続ヘアピン）, `WreckFx.ts`（地形で隠す）, `tests/tougeTerrain.test.ts` `tougeProps.test.ts` `hairpinSigns.test.ts`
- [x] **7-4 コース選択 4 枚・共有・ランキング**（4.2 / 4.3）— `src/ui/styles.css`, `tests/shareText.test.ts`（`COURSES` から）, `tests/ranking.test.ts`（`moonridge_v1`）
- [ ] **7-5 （ユーザー作業あり：投入）ランキング板の設定** — `npm run online-config` → `firebase database:set /v1/config/boards online-config.json`（`moonridge_v1: { minMs: 39984, maxMs: 120000, enabled: true }` を含む）。**新版の公開前に**投入する。
- [ ] **7-6 （ユーザー作業あり：実機）見た目・性能・難易度の確認**（6.2）— `?course=4`（夜の見え方・ヘッドライト・法面にカメラが潜らない）、`?course=4&bot=1&debug=1`（draw calls ≤ 100・FPS）、スマホ横画面のコース選択 4 列、メダル（68 / 75 / 86 s）の PLAYTEST。
