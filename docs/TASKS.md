# 限界ドリフト・ミリ単位パーキング 実装タスク書（TASKS）

> 仕様は [SPEC.md](./SPEC.md) を正とする。各タスクは 1〜3 ファイル程度の変更で完結させ、完了条件を満たしたらチェックを入れる。
> 共通の確認コマンド: `npm run dev`（目視） / `npm test`（Vitest） / `npm run build`（型チェック＋ビルド）
> 純粋ロジック（`physics/` `gameplay/`）は必ずテストを伴う。

---

## Phase 1: MVP（走る・ドリフトする・枠に停める・ミリ単位で計測する）

- [x] **1-1 プロジェクト雛形**
  - 対象: `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/main.ts`
  - 内容: Vite + TS(strict) + three を導入。`#app` に WebGLRenderer、回転する Box を描画。scripts: `dev` / `build`(`tsc --noEmit && vite build`) / `test`。
  - 完了条件: `npm run dev` で回転Boxが表示、`npm run build` が成功。

- [x] **1-2 テスト基盤と 2D 数学**
  - 対象: `vitest.config.ts`, `src/physics/math2d.ts`, `tests/math2d.test.ts`
  - 内容: Vitest 導入。`wrapPi`, `lerpAngle`, `rotate`, `dot`, `obbCorners`, `polygonArea`, `clipConvex`(Sutherland–Hodgman) を実装（SPEC 0章の座標規約に従う）。
  - 完了条件: `npm test` 緑。正方形同士の 50% 重なり面積・回転45°の角座標などのケースが通る。

- [x] **1-3 ゲームループと TimeFx**
  - 対象: `src/core/Game.ts`, `src/core/TimeFx.ts`, `src/main.ts`
  - 内容: rAF + 固定ステップ 1/120s + 補間 alpha（SPEC 1.1）。TimeFx は `timeScale` 固定1.0の最小実装（hitStop/slowMo は Phase 3）。
  - 完了条件: 画面左上に FPS・物理ステップ数/秒(≈120)を表示。タブ切替復帰で暴走しない。

- [x] **1-4 入力**
  - 対象: `src/core/Input.ts`
  - 内容: キーボード取得、SPEC 2.1 のアナログ化（throttle/brake/steer のランプ）、`R`/`Enter`/`Esc` の押下エッジ検出。
  - 完了条件: デバッグ表示で W/S/A/D/Space の値が仕様どおりの時間で 0↔1 に遷移。

- [x] **1-5 車両物理（グリップ走行）**
  - 対象: `src/config/tuning.ts`, `src/physics/CarPhysics.ts`, `tests/carPhysics.test.ts`
  - 内容: SPEC 2.2/2.3 の縦方向・ヨー・横減衰（ドリフト無し、gripBlend=1固定）。`stepCar` は in-place 更新。
  - 完了条件: テスト — 全開10sで最高速 ≤ 28m/s／ブレーキで逆走しない／停止状態でブレーキ保持→後退／右ステアで heading 減少。

- [x] **1-6 車両物理（ドリフト・サイドブレーキ）**
  - 対象: `src/physics/CarPhysics.ts`, `tests/carPhysics.test.ts`
  - 内容: ドリフト突入/離脱、gripBlend 補間、サイドブレーキ、DRIFT_MOMENTUM_TRANSFER、MAX_SLIP クランプ。
  - 完了条件: テスト — 15m/sでサイド+フルステア0.5sで slip>20° かつ drifting=true／入力解除後 1s 以内に drifting=false／slip が 70° を超えない。

- [x] **1-7 最小シーンと車両表示・簡易カメラ**
  - 対象: `src/render/Renderer.ts`, `src/render/CarView.ts`, `src/camera/CameraRig.ts`
  - 内容: 地面 Plane、ライト、車体 Box(4.2×1.8)。物理状態を alpha 補間して反映。チェイスカメラ（SPEC 5.2 の固定オフセット＋指数補間のみ）。
  - 完了条件: `npm run dev` でキーボード運転でき、ドリフトで車体と進行方向がズレて見える。

- [x] **1-8 駐車判定ロジック**
  - 対象: `src/gameplay/ParkingJudge.ts`, `tests/parkingJudge.test.ts`
  - 内容: SPEC 3.2〜3.5（posErr, dLong/dLat, angleErr＋allowReverse, 4隅ズレ, insideRatio, lineTouch）。
  - 完了条件: テスト — 理想姿勢で全て0/insideRatio=1／+3mm横ずれで posErr=3.0, dLat=+3／θs+π で allowReverse 時 angleErr=0／枠外に半分出ると insideRatio≈0.5。

- [x] **1-9 ランク・スコア**
  - 対象: `src/config/ranks.ts`, `src/gameplay/Scoring.ts`, `tests/scoring.test.ts`
  - 内容: SPEC 3.6 のランク（位置/角度の低い方＋収まり率・接触上限）、3.7 のスコア式。
  - 完了条件: テスト — 4mm/0.3° → GOD、4mm/0.8° → S、白線踏み時は最高 B、接触1回で GOD→S、理論最大 18000、MISS は 0。

- [x] **1-10 停車確定判定**
  - 対象: `src/gameplay/StopDetector.ts`, `tests/stopDetector.test.ts`
  - 内容: SPEC 1.4 の条件判定と v/ω スナップ。insideRatio<0.5 停止時は `hint` を返す。
  - 完了条件: テスト — アクセル保持中は確定しない／枠外停止は確定しない／条件成立ステップで即 true。

- [x] **1-11 ステージ型と Stage 1 データ、枠表示**
  - 対象: `src/stages/StageTypes.ts`, `src/stages/stage01.ts`, `src/render/builders/ParkingSpot.ts`
  - 内容: SPEC 6.1 の型、Stage 1 の数値（6.3）。枠フレーム（白線4本）と枠中心マーカー（仮の黄色Box）。
  - 完了条件: 起動時に Stage 1 の開始位置・初速で走り出し、正面奥に枠が見える。

- [x] **1-12 状態遷移とプレイ進行**
  - 対象: `src/core/StateMachine.ts`, `src/gameplay/RunSession.ts`, `src/states/*.ts`（Ready/Playing/Judge/Result/Fail の最小版）
  - 内容: READY(カウント1.8s)→PLAYING→JUDGING→RESULT、TIME UP→FAIL。タイマー・ドリフト時間・接触数を RunSession に集約。
  - 完了条件: 枠内で停止すると RESULT へ、12s 経過で FAIL へ遷移（コンソールログで遷移確認）。

- [x] **1-13 最小 HUD とリザルト**
  - 対象: `src/ui/Hud.ts`, `src/ui/ResultScreen.ts`, `src/ui/styles.css`
  - 内容: タイマー・速度・ドリフト角（テキスト）。リザルトにランク、posErr(mm 小数1桁)、dLong/dLat、angleErr、insideRatio、タイム、スコア内訳。
  - 完了条件: 停車後にミリ単位の数値が表示され、`?debug=1` の判定ポリゴン値と一致。

- [x] **1-14 即リトライ**
  - 対象: `src/states/*`（共通処理）, `src/core/Game.ts`
  - 内容: SPEC 1.3 の手順で R による即時リセット（カメラスナップ含む）。
  - 完了条件: PLAYING/RESULT/FAIL のどこからでも R で 1 フレーム以内に READY 開始。連打 50 回でメモリ増加・カクつきなし（DevTools Performance で確認）。

**✅ Phase 1 完了条件**: Stage 1 を 10〜15 秒で 1 プレイでき、停車位置が mm で表示され、R で即やり直せる。`npm test` 全緑。

---

## Phase 2: コースと操作感（街並み・衝突・カメラ・複数ステージ）

- [ ] **2-1 衝突判定**
  - 対象: `src/physics/Collision.ts`, `tests/collision.test.ts`
  - 内容: OBB-OBB / OBB-円 の SAT、押し出し・反発応答（SPEC 2.4）、接触イベント判定（|vN|>1.5）。
  - 完了条件: テスト — 正面衝突で貫通しない／斜め接触で接線速度が残る／低速接触は接触カウントされない。

- [ ] **2-2 障害物の配置と衝突統合**
  - 対象: `src/render/builders/Obstacles.ts`, `src/states/PlayingState.ts`
  - 内容: wall/building/parkedCar/pylon/planter/guardrail の生成と物理側 OBB 登録。パイロンの吹っ飛び演出。
  - 完了条件: Stage 1 の左右駐車車両・奥の壁に当たると止められ、HUD の接触数が増える。

- [x] **2-3 道路・白線・横断歩道・歩道**
  - 対象: `src/render/builders/Road.ts`, `Crosswalk.ts`, `Sidewalk.ts`
  - 内容: SPEC 6.4 の色・寸法。白線は polygonOffset、横断歩道/タイルは InstancedMesh。
  - 完了条件: Z-fighting なし、ドローコール増加 ≤ 10（`renderer.info` で確認）。

- [x] **2-4 建物・木・パレット**
  - 対象: `src/render/builders/Buildings.ts`, `Trees.ts`, `src/config/palette.ts`
  - 内容: seed 固定の手続き配置、ローポリ・フラットシェーディング、共有マテリアル（`src/render/Materials.ts` も可）。
  - 完了条件: 同じ seed で毎回同じ街並み。60fps 維持。

- [x] **2-5 ライティング・空・影**
  - 対象: `src/render/Renderer.ts`
  - 内容: Hemisphere + Directional（影 2048、車追従）、グラデーション空、Fog。
  - 完了条件: 車と建物に影が落ち、遠景がフォグで馴染む。

- [x] **2-6 ローポリ車体モデル**
  - 対象: `src/render/CarView.ts`
  - 内容: Box/Cylinder 組み合わせの車体（ボディ・キャビン・ライト・4輪）、前輪の舵角表示、車輪回転、ドリフト時のわずかなロール。判定フットプリント（4.2×1.8）と見た目の外寸を一致させる。
  - 完了条件: `?debug=1` の判定矩形と車体外形がズレていない。

- [ ] **2-7 カメラ完全版（ドリフト遅延・FOV・接近カメラ）**
  - 対象: `src/camera/CameraRig.ts`, `src/config/camera.ts`
  - 内容: SPEC 5.2〜5.4、5.7（スナップ）。モードブレンド方式。※5.2/5.3（FOV・ドリフト遅延・横ずらし・ロール）は実装済み。残りは接近カメラ(5.4)と `C` 切替。
  - 完了条件: ドリフト中にカメラが遅れて回り込み、枠 12m 以内で高めの視点に滑らかに移行、`C` で視点切替。

- [ ] **2-8 目標マーカーと発光枠**
  - 対象: `src/render/builders/Marker.ts`, `src/render/builders/ParkingSpot.ts`
  - 内容: SPEC 6.4 のひし形マーカー（回転・上下・接近でフェード）、枠フレームの明滅と予測ランク色。
  - 完了条件: スタート地点から枠位置が一目で分かる。近づくとマーカーが透けて車が見える。

- [ ] **2-9 リアルタイム精度ゲージ**
  - 対象: `src/ui/PrecisionGauge.ts`, `src/ui/Hud.ts`
  - 内容: SPEC 3.8 / 7.1（mm・角度・収まり率・予測ランク色・ミニ俯瞰 SVG）。
  - 完了条件: 枠 10m 以内で表示され、停止時の値がリザルトと一致。

- [ ] **2-10 デバッグパネル**
  - 対象: `src/debug/DebugPanel.ts`, `src/main.ts`
  - 内容: `?debug=1` で lil-gui（tuning/camera/ranks を実行時変更）、判定ポリゴン可視化、FPS。`?stage=N` 直接起動。
  - 完了条件: スライダー変更が即座に挙動へ反映。

- [ ] **2-11 Stage 2 / Stage 3**
  - 対象: `src/stages/stage02.ts`, `src/stages/stage03.ts`, `src/stages/index.ts`
  - 内容: SPEC 6.3 の数値どおり。`StageBuilder` でキャッシュ構築（`src/render/StageBuilder.ts`）。
  - 完了条件: 各ステージをパータイム付近でクリア可能（作者プレイで確認）、Enter で次ステージへ。

**✅ Phase 2 完了条件**: 3 ステージが街並み付きで遊べ、ドリフトして枠に入れる手応えがある。

---

## Phase 3: Juice（ヒットストップ・スロー・演出・サウンド）

- [ ] **3-1 TimeFx 完全版**
  - 対象: `src/core/TimeFx.ts`, `tests/timeFx.test.ts`
  - 内容: hitStop / slowMo / approachSlow の最小値合成、実時間管理（SPEC 4.1）。
  - 完了条件: テスト — hitStop(120)中 timeScale=0、slowMo(0.15,1200,400) が 1.6s 後に 1.0。

- [ ] **3-2 カメラシェイク**
  - 対象: `src/camera/Shake.ts`, `src/camera/CameraRig.ts`
  - 内容: trauma 方式（SPEC 4.7）、実時間で減衰。
  - 完了条件: 衝突・停車で揺れ、0.7s 程度で収まる。

- [ ] **3-3 ヒットストップ／スロー状態と GOD タイムライン**
  - 対象: `src/states/HitStopState.ts`, `src/states/ShowcaseState.ts`, `src/states/JudgeState.ts`
  - 内容: SPEC 4.2/4.3 のランク別分岐とタイムライン（イベント発火で演出側に通知）。**S ランク（GODの1つ下）にも軽めのヒットストップ（60ms・trauma 0.35・橙フラッシュ・弱インパクトSE）を必ず入れ、初見でも気持ちよさが出るようにする。**
  - 完了条件: `?debug=1` の「GOD を強制」ボタンで 120ms 静止 → スロー → リザルトの流れが再現。「S を強制」で 60ms 静止＋軽い揺れ＋橙フラッシュが出る。

- [ ] **3-4 ビューティーカメラ・リザルトカメラ**
  - 対象: `src/camera/CameraRig.ts`
  - 内容: SPEC 5.5 / 5.6（周回・遷移イージング、4隅ズレ線は 3-7 で描画）。
  - 完了条件: GOD 時に斜め上から車と枠に寄り、ズレの少なさが視認できる。

- [ ] **3-5 スキッドマーク**
  - 対象: `src/render/SkidMarks.ts`
  - 内容: SPEC 4.5 のリングバッファ帯。リトライで count=0。
  - 完了条件: ドリフトで後輪 2 本の跡が残る。2000 セグメント超で古いものから上書き、ドローコール 1。

- [ ] **3-6 パーティクル（煙・紙吹雪・衝撃波リング）**
  - 対象: `src/render/Particles.ts`
  - 内容: SPEC 4.6 の白煙、GOD の紙吹雪 120 個、金色リング。Instanced プール、ゲーム時間更新。
  - 完了条件: スロー中に煙がゆっくり漂う。リトライで全消去。

- [ ] **3-7 画面オーバーレイ演出**
  - 対象: `src/ui/Overlay.ts`, `src/ui/styles.css`
  - 内容: フラッシュ、ビネット、ランクスタンプ（easeOutBack）、数値カウントアップ、リザルト俯瞰の 4 隅ズレ線。
  - 完了条件: GOD タイムライン（SPEC 4.2）の表示タイミングどおりに出る。

- [ ] **3-8 オーディオ基盤とエンジン音**
  - 対象: `src/audio/AudioEngine.ts`, `src/audio/EngineSound.ts`
  - 内容: master→lowpass→compressor、初回入力で resume、エンジン音（仮想ギア）、M でミュート。
  - 完了条件: 加速でピッチが上がりギアチェンジ感がある。スロー中はこもる。

- [ ] **3-9 スキール音・効果音一式**
  - 対象: `src/audio/SkidSound.ts`, `src/audio/Sfx.ts`
  - 内容: SPEC 4.8 のスキール、インパクト、ピタッ、チャイム、ファンファーレ、カウントダウン、衝突、ブザー。EventBus 購読で発火。
  - 完了条件: GOD 停車の瞬間に低音インパクトが鳴り（timeScale 0 でも遅延なし）、リザルトでファンファーレ。

- [ ] **3-10 接近スロー**
  - 対象: `src/states/PlayingState.ts`, `src/core/TimeFx.ts`
  - 内容: SPEC 4.4 の予測停止点判定。設定フラグで ON/OFF。
  - 完了条件: ピタ止めしそうな減速時だけ 0.6 倍スローになり、操作が破綻しない。

**✅ Phase 3 完了条件**: 5mm 以内で止めた瞬間に「静止→スロー→寄り→スタンプ→重低音」が揃い、何度も狙いたくなる。

---

## Phase 4: ステージ拡充・保存・ゴースト・ポリッシュ

- [ ] **4-1 Stage 4（S字クランク狭小枠）**
  - 対象: `src/stages/stage04.ts`, `src/stages/index.ts`
  - 内容: SPEC 6.3 のパイロンゲート・プランター・2.1×4.6 枠。パイロン減点。
  - 完了条件: 18s 以内にクリア可能、パイロン接触でスコア -300。

- [ ] **4-2 屋上フロアと落下**
  - 対象: `src/render/builders/Rooftop.ts`, `src/states/FailState.ts`, `src/states/PlayingState.ts`
  - 内容: フロア多角形外で FALLING（重力・ピッチ回転）→ 0.8s 後 COURSE OUT。遠景の縮小街並み。
  - 完了条件: 柵のない端から出ると落下演出後に FAIL、R で即復帰。

- [ ] **4-3 Stage 5（屋上パーキング）**
  - 対象: `src/stages/stage05.ts`, `src/stages/index.ts`
  - 内容: SPEC 6.3 のガードレール・柱・柵なし区間・枠。
  - 完了条件: 180° ドリフトターン→流し込みで 20s 以内にクリア可能。

- [ ] **4-4 セーブデータ**
  - 対象: `src/save/SaveStore.ts`, `tests/saveStore.test.ts`
  - 内容: SPEC 7.4 のスキーマ、バージョン、例外時のメモリフォールバック、自己ベスト更新判定。
  - 完了条件: リロード後もベストが残る。localStorage を壊した JSON にしても起動する（テスト）。

- [ ] **4-5 ゴースト記録・再生**
  - 対象: `src/gameplay/Ghost.ts`, `src/render/GhostView.ts`, `tests/ghost.test.ts`
  - 内容: 30Hz 記録、Float32Array⇔base64、補間再生（θ 最短角）、ベスト更新時のみ保存。
  - 完了条件: テスト — encode/decode 往復で誤差 < 1e-5。プレイ中に半透明ゴーストが自己ベストの軌跡を走る。

- [ ] **4-6 リザルト詳細と自己ベスト表示**
  - 対象: `src/ui/ResultScreen.ts`, `src/ui/Hud.ts`
  - 内容: SPEC 7.2 のレイアウト（4隅ズレ、内訳、NEW RECORD、順次カウントアップ、Enter で即表示）。HUD に BEST タイム。
  - 完了条件: ベスト更新項目が金色で NEW 表示。

- [ ] **4-7 タイトル・ステージ選択**
  - 対象: `src/ui/TitleScreen.ts`, `src/ui/StageSelect.ts`, `src/states/TitleState.ts`
  - 内容: SPEC 7.3。アンロック条件（前ステージ C 以上）、カードにベスト表示、背景でゴースト走行。
  - 完了条件: タイトル→選択→プレイ→Esc でタイトルに戻れる。

- [ ] **4-8 ゲームパッド・設定**
  - 対象: `src/core/Input.ts`, `src/ui/StageSelect.ts`（設定パネル）
  - 内容: Gamepad API（SPEC 2.1）、音量・接近スロー・commitMode・ゴースト表示の設定を保存。
  - 完了条件: Xbox 互換パッドで全操作可能。設定がリロード後も保持。

- [ ] **4-9 パフォーマンス最適化**
  - 対象: `src/render/StageBuilder.ts`, `src/render/Materials.ts`
  - 内容: 静的メッシュのジオメトリ結合（mergeGeometries）、マテリアル共有、毎フレーム new の排除。
  - 完了条件: 全ステージでドローコール ≤ 200・三角形 ≤ 150k、内蔵GPU で 60fps、`npm run build` の gzip ≤ 400KB。

- [ ] **4-10 チューニング・プレイテスト**
  - 対象: `src/config/tuning.ts`, `src/config/ranks.ts`
  - 内容: 各ステージを 20 回ずつプレイし、PAR 達成可能性・GOD 率（目標 3〜5%）・ドリフトの気持ちよさを調整。調整結果を SPEC の数値表へ反映。
  - 完了条件: 全ステージで「10〜20 秒で 1 プレイ完結」「GOD が狙えば出る」状態。

- [ ] **4-11 デプロイ**
  - 対象: `vite.config.ts`, `.github/workflows/deploy.yml`（任意）
  - 内容: `base` 設定と静的ホスティング（GitHub Pages 等）向けビルド。
  - 完了条件: `npm run build && npm run preview` で本番相当が動作。

**✅ Phase 4 完了条件**: 5 ステージ・自己ベスト・ゴースト・演出・サウンドが揃い、即リトライで延々遊べる。
