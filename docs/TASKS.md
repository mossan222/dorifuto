# HIGHWAY DRIFT ATTACK（仮称）実装タスク書（TASKS）

> 仕様は [SPEC.md](./SPEC.md) を正とする（v1.1。v1.1 の追加要素は SPEC 11章・本書 Phase 5）。各タスクは 1〜4 ファイル程度で完結させ、完了条件を満たしたらチェックを入れる。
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
