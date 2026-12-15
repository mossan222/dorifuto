# SPEC: 1 人称コックピット視点 ＋ スタート時イントロカメラ（v1.6 案）

> 状態: **実装済み（2026-12-15）**。7 章の確認事項はすべて A で確定。実装時に設計から変えた点は各節に「実装:」で記し、8 章にまとめた。
> 関連: docs/SPEC.md 6.1–6.3（チェイスカメラ / FOV / シェイク）、1.2–1.3（状態遷移・リトライ）、3.6（ミニターボ）、3.8（タッチ）、5.6（保存）、16.4–16.5（MP カウントダウン）、SPEC_DRIFT_AND_SKINS 3（スキン）、SPEC_TOUGE_COURSE 3.6（地形クリアランス）。

---

## 0. 要約

| 項目 | 方針 |
|---|---|
| 視点 | `cameraView: 'chase' \| 'cockpit'` を Settings に追加（既定 `chase`）。PC は **V キー**、スマホは上部ボタン列に **VIEW** ボタン。設定メニュー・ポーズメニューからも切替。 |
| 内装 | Three.js プリミティブで生成・頂点カラーで統合。**追加 4 ドローコール / 隠すもの 11 ドローコール → 1 人称時は差し引き −7**。 |
| ボンネット | 既存ボディをそのまま表示（車室シェル・ガラスは外向き片面なので車内からはバックフェースカリングで消える）。スキンの塗装・形状（REQUIEM の長いボンネット、PANDA のポップアップライト）がそのまま見える。 |
| 視線追従 | `車体ヨー + δ`。δ ＝ 滑り角（速度ベクトル）× 0.6 ＋ 舵角先読み ＋ 道路先読み、±38° でクランプ、臨界減衰ばねで平滑化、角速度上限 150°/s。 |
| 酔い対策 | 水平線 65% 安定化、シェイク位置 0.2 倍・回転 0.35 倍、FOV 演出 0.5 倍、頭部オフセットばね（最大 8 cm）。 |
| MT 表示 | メーターフード上の **12 連 LED バー**（青/橙/紫、点灯数でも段階が分かる）＋ **A ピラー内側の発光ストリップ** ＋ レベルアップ時の画面端パルス（CSS）。HUD の MT ゲージは残す。 |
| イントロ | **既存カウントダウン 1.35 s（0.45 s × 3）内に収める**。「3」で斜め前からフロントマスク → 「2」「1」で側面を回り込み → `GO!` でライブのチェイス姿勢と完全一致（ブレンド重み w=1）。 |
| 1 人称行き | 後方斜め上まで回り込んだ t=1.05 s で **スナップショット・クロスフェード 0.18 s**（ボディ貫通フレームを一度も描かない）、車内到着イージング後 GO。 |
| 干渉回避 | READY 中は車も一般車も静止 → イントロ開始時に経路を 24 点サンプルして **壁（track.wallLeft/Right − 0.8 m）・路面/地形（clearCamera 流用）・障害物** に対して半径を事前補正し、平滑化した固定経路を再生（毎フレームの補正ジッタなし）。回り込み側は「道幅の広い側」を自動選択（MOONRIDGE は右）。 |

---

## 1. 既存コード調査結果

### 1.1 `src/camera/CameraRig.ts`（チェイスカメラ）
- 単一クラスで「追従位置計算 → `clearCamera` → `apply()`（position / lookAt / roll / shake / FOV）」を毎フレーム実行。**視点モードの概念はない**。
- 状態: `yaw`（heading と速度方向のブレンド、ドリフト中は `yawRateDrift` で遅れる）、`slide`、`lateral`、`roll`、`fov`、`kickFov`、`dolly`、`gapEnv`、`shake`、`frozen`。
- `snap(pose, surface, ground)`: 全状態を即時リセットしてチェイス位置へ。`Game.resetRun()`（リトライ）と debug テレポートから呼ばれる。
- `freeze()`: コースアウト（SPEC 11.3）時にその場で停止し車を注視。
- `subscribe(bus)`: `contact / damage / crash / courseOut / land / boost` で trauma 追加・FOV キック。
- 設定反映: `shakeScale`、`fovFx`（`core/settingsApply.ts` 経由）。
- 呼び出し順（`Game.frame`）: `computePose → applyFall → carView.sync → fx.update → … → cameraRig.update → renderer.follow → camera.updateMatrixWorld → cull → render`。**車体の姿勢が確定した後にカメラが動く**ので、コックピットカメラは `carView` の body 行列をそのまま参照できる。
- チェイス目標: car-local `offset (0, 2.9, −7.0)`、注視点 `lookAheadBase 12 m` 前方・高さ `0.6`、`fov.base 62°`（vertical）、`near 0.1 / far 1200`。

### 1.2 `src/camera/cameraClearance.ts`
- Three 非依存の純粋 TS。`clearCamera(cam, car, surface, ground, minClear, cfg)` がカメラを
  ① 直下の路面 + minClear、② 周囲 `RING 1.5 m` の地形 + minClear、③ 車→カメラの視線 `LOS_SAMPLES 12` 点が地形 + `LOS_MARGIN 0.4` を下回らない高さ、まで持ち上げ、`MAX_LIFT 4 m` を超えると `PULL_STEPS [0.8, 0.6, 0.45]` で車側へ寄せる。
- `ground` は峠（MOONRIDGE）のみ（`CourseBuilder.groundAt` → `TougeTerrain.heightAt`）、都市コースは `surface` のみ。
- **壁（ガードレール）方向の横クランプは持たない**（チェイスは常に車の真後ろ付近なので不要だった）。イントロでは横方向クランプを新設する必要がある。

### 1.3 カウントダウン状態遷移（`src/states/ReadyState.ts`、`config/race.ts`）
- `RACE.COUNT_STEP = 0.45 s` → 「3」(0–0.45) 「2」(0.45–0.90) 「1」(0.90–1.35) → **t = 1.35 s で `GO!`**（`go()` が `countdown {n:0}` を emit し `playing` へ）。
- 経過時間はモジュール変数 `t`（realDt 加算）。ポーズ（`fsm.suspend('paused')`）中は `update` が呼ばれず t が止まる。**カメラへのフックはない**。
- READY 中はステア・スロットルの事前入力のみで車は動かない（前輪の切れ角は描画される）。一般車も sim が進まないので静止。
- **MP（SPEC 16.4）**: `countdownAt(raceTime, COUNT_STEP)` で共有時計に同期。`MP_START_DELAY = 5000 ms` のため READY 突入から約 3.6 s は表示なし（null）→ 最後の 1.35 s で 3·2·1。遅刻参加は `n === 0` で即 `mpLateStart` → GO。
- **リトライ**: `Game.retry()` → `resetRun()`（`cameraRig.snap`、`carView.reset/sync`）→ 同フレームで `fsm.change('ready')`。R キー / タッチ ↺ / `?bot=1` の自動リトライ（`BOT_WRECK_RETRY 2 s`）すべて同じ経路。
- タイトル / LOBBY のデモは `demoStep()` でチェイスカメラのまま（READY を通らない）。

### 1.4 `src/render/CarView.ts` / `src/render/car/CarMesh.ts` / `proceduralCar.ts`
- 階層: `CarView.root`（pose: x,y,z / heading / 路面 pitch・bank、`rotation.order 'YXZ'`）→ `model.root` → `model.body`（サスペンションの roll/pitch）＋ `wheels[i].pivot → spin`（root 直下）。ブロブ影は `CarView.root` 直下。
- `setSkin()` は **モデルを作り直して旧マテリアルを dispose**（アフターファイアの子だけ移植）。→ 内装メッシュも skin 変更時に付け替える必要あり。
- メッシュ構成（sport）: paint / trim / glass / head / tail / reverse / pipe ＋ 4×(tire, rim) ＝ **15 ドローコール**（hearse・panda は paint2 / chrome で +1〜2）。
- **車室シェル（`hexahedron`）とガラス面は外向き片面**（`MeshPhong` 既定 `FrontSide`）。カメラが車室内に入ると内側からは全面バックフェースで描かれない → ボディを表示したままでも前方視界は開く。ボンネット上面・ミラー・PANDA のライトポッドは表向きに見える。
- 主要寸法（car-local、+Z 前、+X 左、原点は接地面中心）:

| style | フロントガラス下端 (z, y) | ルーフ前端 (z, y) | ボンネット先端 y | 備考 |
|---|---|---|---|---|
| sport (STREET RED) | (0.75, 0.90) | (0.00, 1.36) | 0.76 @ z≈1.94 | ミラー y1.0 z0.62 |
| hearse (REQUIEM) | (0.55, 0.90) | (−0.10, 1.32) | 0.80 | ロングノーズ、クロームグリル |
| panda (TOUGE PANDA) | (0.70, 0.84) | (≈0.0, 1.30) | 0.72 | 低いフラットフード上にポップアップライトポッド y≈0.88 |

- 車寸法 `TUNING`: 全長 4.2 / 全幅 1.8 / ホイールベース 2.6 / `STEER_MAX_LOW 32°`。

### 1.5 その他の制約
- スキン（`config/skins.ts`）: `default` STREET RED `#ff4d3d` / `hearse` REQUIEM `#0d0e12`＋カーテン `#3b3444`＋クローム `#dfe5ec` / `panda` TOUGE PANDA 白 `#f3f3ef`＋黒 `#15161a`。
- MT 色（`PALETTE`）: `mt1 #3fa9ff`（青） / `mt2 #ff9a1f`（橙） / `mt3 #c04bff`（紫）。`MiniTurbo.level` と `segmentFill(seg)` がある。`driftLevel` イベントでレベルアップ SE。火花（`DriftSparks`）は後輪付近＝1 人称では画面外。
- HUD: MT ゲージは画面下中央（タッチ時 `bottom 18px`）。タッチ時はスピードメーターが右上ボタン列の下へ移動。上部右ボタン列 `.touch-top` = AUTO / ❚❚ / ↺（各 48 px）。
- 使用キー: レース中 R（リトライ）・G（ゴースト）・Esc/P（ポーズ）。C/O/L/V はメニュー・LOBBY 専用 → **V はレース中（READY/PLAYING）未使用**。
- 保存: `Settings` は `getSettings()` で型ごとに sanitize（number / boolean）。フィールド追加は後方互換（未定義 → 既定値）で `SAVE_VERSION` 変更不要。
- ゴースト（PB / 1 位）は **PLAYING のみ表示** → GO の瞬間に自車と完全に重なる（`GHOST.NEAR_DIST 3 m` で不透明度 0.15）。MP のリモート車も同じグリッドに重なる（`MP_FADE_NEAR 6 m` で 0.3）。
- 一般車は `TRAFFIC.SAFE_AHEAD 120 m` 以内に置かれない → グリッド周辺に一般車はいない。暴走族は retry 時に `spawn` イベント（出現位置は要確認、テストで保証する: 6.2）。
- `Renderer.overlay` は単一の `OverlayPass`（スピードライン用）。クロスフェード用のパス追加が必要。
- コース別グリッド:

| コース | lanes | 半幅 (壁まで) | startLane → d0 | 左壁まで / 右壁まで | 備考 |
|---|---|---|---|---|---|
| BAYSIDE | 3 | 6.8 m | 1 → 0.0 | 6.8 / 6.8 | 都市・高架 |
| MIDTOWN | 3 | 6.8 m | 1 → 0.0 | 6.8 / 6.8 | startS 0（周回） |
| SKYLINE | 4 | 8.6 m | 1 → −1.8 | 6.8 / 10.4 | 立体交差（Stacking） |
| **MOONRIDGE** | 2 | **5.6 m**（路肩 2.0） | **0 → −1.8（左車線）** | **3.8 / 7.4** | 夜・下り 180 m で −6 m（≈ −3.3%）、壁外は切土/盛土地形 |

（d は track 横位置、負 = 左。半幅は分岐車線なしの値）

---

## 2. 1 人称コックピット視点

### 2.1 視点モードと状態ごとの扱い

| 状態 | chase 選択時 | cockpit 選択時 |
|---|---|---|
| TITLE / COURSE_SELECT / LOBBY（デモ）/ RESULT / MP_RESULT | チェイス | **チェイス固定**（メニュー背景は車を見せる） |
| READY | イントロ → チェイス | イントロ → コックピット（3 章） |
| PLAYING | チェイス | コックピット |
| PAUSED | 直前のまま | 直前のまま（メニューで切替 → 再開時に反映） |
| FINISH | チェイス | **クロスフェードでチェイスへ**（ゴール通過・NEW RECORD スロー演出は外から見せる） |
| WRECKED（crash / courseOut） | 既存どおり（courseOut は freeze） | **ハードカットでチェイスへ**（`chase.snap(pose)` → courseOut なら `freeze()`）。事故はカットが自然で、車内視点のまま車が落下していく破綻を避ける |

- 切替入力: V キー（READY / PLAYING、ソロ・MP とも可。カメラのみなので公平性に影響なし）、タッチ VIEW ボタン（`pressVirtual('KeyV')`）、ポーズメニュー「👁 視点切替 [V]」、設定メニュー行「カメラ視点 3人称 / 1人称」。
- PLAYING 中の切替は **0.12 s のスナップショット・クロスフェード**（3.5 節の仕組みを共用）。切替は即座に Settings へ保存。

### 2.2 カメラ位置（アイポイント）

- 車種（style）ごとに `config/cockpit.ts` に定義。運転席は右ハンドル（確認事項 Q4）。

| style | eye (x, y, z) car-local | 根拠 |
|---|---|---|
| sport | (−0.36, 1.17, 0.00) | ルーフ 1.36（頭上 19 cm）。ガラス下端が eye から −19.8° |
| hearse | (−0.36, 1.15, −0.14) | ガラス下端が 0.55 と後退、ルーフ 1.32。ガラス下端 −19.9° |
| panda | (−0.36, 1.12, −0.07) | 低いルーフ 1.30・低いフード 0.84。ガラス下端 −20.0° |

- 実装: 当初案（z −0.30 / −0.45 / −0.35）ではダッシュ上面が −12° 付近まで見えてしまう（2.3 の検算が誤り）ため、**eye を前へ出してガラス下端を約 −20° に置き、ダッシュ後端の縁（リップ）をその視線上に置く**方式に変更。ダッシュ上面は常に「縁が一直線」に見え、面は映らない。

- eye は `model.body` のローカル座標 → **サスペンションの roll/pitch・ホップ・着地沈み込みに追従して位置は動く**（姿勢は 2.4 で安定化）。
- 計算: `carView.model.body.updateWorldMatrix(true,false)` 後に `eyeWorld = body.matrixWorld × eyeLocal`。
- テストで保証: eye がルーフ内面より ≥ 0.10 m 下、フロントガラス面より ≥ 0.25 m 後方、ステアリング面より ≥ 0.35 m 後方（near 0.1 でクリップしない）。

### 2.3 FOV と画面レイアウト（スマホ横画面対応）

- 水平 FOV 基準で決める（横長スマホで縦が潰れすぎない／広角で歪みすぎない）:
  `vFOV = clamp(2·atan(tan(hFOV_TARGET/2) / aspect), 50°, 66°)`、`hFOV_TARGET = 95°`。
- 実装: vFOV 上限はコンパクト時 58°（`V_FOV_MAX_COMPACT`）。
- 基本ピッチ（実装）: 固定値ではなく**画面ごとに解く**。内装の最上端（ダッシュ縁・メーターフード・ステアリング上端のうち最も高い角度、`interiorTopDeg`）が画面下から **通常 23% / コンパクト（viewport 高さ ≤ 430 px）18%** に来るピッチを求め、`[−6°, −0.5°]` と「水平線が画面上から 44.25% より上に行かない」でクランプ（`cockpitLayout`）。
- 速度 FOV 演出はチェイスの 0.5 倍（speed +7、boost +4.5、drift +1.5、kick ×0.5、air ×0.5、gap 演出なし）、上限 `vFOV + 14°`。dolly・gap の引き/持ち上げは無効（車内固定のため）。`fovFx = false` なら固定。
- 実装値（sport、内装最上端 −19.8°。hearse / panda もピッチが ±0.2° 違うだけでほぼ同じ）:

| 画面 | vFOV | hFOV | ピッチ | 水平線 (上から) | 内装占有 (下から) |
|---|---|---|---|---|---|
| 667×375（iPhone SE 横） | 58.0°(clamp) | 89° | −0.5° | 49% | 18% |
| 844×390 | 53.5° | 95° | −1.9° | 47% | 18% |
| 932×430 | 53.5° | 95° | −1.9° | 47% | 18% |
| 1280×720 / 1920×1080 | 63.1° | 95° | −1.5° | 48% | 23% |
| 1024×768 | 66.0°(clamp) | 82° | −0.5° | 49% | 23% |

- 受け入れ基準: **内装の占有 15–21%（コンパクト）/ ≤ 27%（通常）、水平線は上から 44–50%**、vFOV 50–66°。
- HUD 両立: タッチ時はダッシュ領域＝左右のタッチパッドの帯（下 ~33%）と重なり、前方の視界を奪わない。MT ゲージ（下中央）はダッシュ上（暗背景）に載り可読性が上がる。LED バー（2.6）は上から ~70–75% 付近でゲージ（下 ~10%）と重ならない。カウントダウン `hud-center`（上 38%）は空〜道路上。
- コンパクト時はステアリングを −0.04 m 下げ、上側リムのみ見せる。

### 2.4 姿勢（ピッチ / ロール）と水平線の安定化

```
yaw   = pose.heading + δ                         （δ: 2.5 の視線追従）
pitch = pose.pitch                     × 1.00     （路面勾配は完全追従: 坂でボンネットが動かない）
      + bodyPitch (CarView 加減速)      × 0.40
      + airPitch  (ジャンプ)            × 0.50
      + PITCH_BASE (cockpitLayout が画面ごとに解く値、2.3)
roll  = pose.bank × 0.35 + bodyRoll × 0.30        （水平線を約 65% 安定化）
```
- 内装は body に固定なので、カメラとの差（最大 ~4°）だけ内装がわずかに傾いて見える → 「頭が水平を保とうとする」自然な見え方で、酔いの主因である水平線の大きな揺れを抑える。

### 2.5 ドリフト時の視線追従（ルックアヘッド）

入力: `ψh = heading`、`v = (vx, vz)`、`speed = |v|`、`ψv = atan2(vx, vz)`、`β = wrapπ(ψv − ψh)`（車体に対する進行方向）、`steer`（−1..1）、`gripBlend`、`reverseEngaged`、任意で `ψroad`（Game が `track` の `s + D_AHEAD` の接線方向を渡す）。

```
w_s     = smoothstep(4, 12 m/s, speed) × (reverseEngaged ? 0 : 1)
          × (1 − smoothstep(100°, 130°, |β|))           // スピン中は正面に戻す
δ_slip  = K_SLIP (0.60) × clamp(β, ±60°) × w_s          // 進行方向へ 6 割振り向く
δ_steer = K_STEER(0.12) × steer × STEER_MAX_LOW         // ターンイン先読み（最大 ±3.8°）
δ_road  = K_ROAD (0.25) × clamp(wrapπ(ψroad − ψh), ±40°) × w_s   // 道の先（ヘアピン出口）
          D_AHEAD = 18 m + 0.4 s × speed
δ_tgt   = clamp(δ_slip + δ_steer + δ_road, ±38°)
```
- 平滑化: 臨界減衰ばね `δ'' = ω²(δ_tgt − δ) − 2ωδ'`、`ω = lerp(5, 7, gripBlend)` rad/s（ドリフト中はゆっくり）、`|δ'| ≤ 150°/s`。
- 例: 40° スライド・60 km/h 以上 → δ_slip 24°（+ 道路先読み数°）。グリップ直進 → 0°。2 m/s 以下 → 0° に戻る。
- 速度ゼロ付近では `ψv` が不定 → `w_s` で 0 に落とす（チェイスの `slideMinSpeed` と同じ発想）。
- A ピラーとの関係: 右ハンドルでは右 A ピラーが正面から約 24° 右（幅 0.06 m ≒ 3.6°）。右へ振り向く左コーナーのドリフトでピラーが視界中央付近を通過する → ピラーは細く・角度上限 38° で一瞬の通過に留める（Q4 でセンター着座を選ぶと左右対称 ±37°）。
- 純粋関数 `cockpitGaze(input, state, dt, cfg)` として `src/camera/cockpitLook.ts` に置き、テスト可能にする。

### 2.6 振動（ブースト・壁接触・ジャンプ着地）の抑え方

- 既存 `Shake` の trauma は共用し、**適用倍率だけ 1 人称用**に下げる: 位置 ×0.20、回転 ×0.35、回転は最大 0.6° にクランプ、`speedFloor` と `SCRAPE_FLOOR` は ×0.5。`settings.shake` 倍率は従来どおり乗算。
- 代わりに **頭部オフセットばね**（car-local、`ω, ζ` の 2 次系、合計 |Δ| ≤ 0.08 m でクランプ → 内装に頭が刺さらない）:

| イベント | 応答 |
|---|---|
| `land`（ジャンプ着地） | 下向き初速 `−0.9 × sev` m/s、ω 14, ζ 0.55（4–6 cm 沈んで戻る）。CarView の着地沈みは eye が body 追従するので自然に乗る |
| `contact`（壁/一般車） | 接触側へ横初速 `0.6 × sev` m/s（側は横加速度の符号から）、ω 12, ζ 0.5 |
| `boost`（mt2/mt3/gate/boso） | 後方初速 `−0.35 / −0.5 / −0.6` m/s、ω 10, ζ 0.7（シートに押し付けられる感覚）。FOV キックは 0.5 倍 |
| 横 G / 前後 G | `Δx = clamp(−a_lat × 0.004, ±0.035)`、`Δz = clamp(−a_long × 0.003, ±0.03)`（CarView の smoothAccel 相当を流用） |
| crash / courseOut | チェイスへハードカット（2.1） |
| ドリフトボタンのホップ | 実装: 1 人称視点では車体にホップを掛けない（`CarView driftHopY` が cockpit で 0）。eye も内装・ボンネットも動かず、画面が跳ねない（3 人称は従来どおり） |

- 実装: `speedFloor` / `SCRAPE_FLOOR` の ×0.5 は `CameraRig.floorScale`（既定 1、1 人称表示中 0.5）で行う。

### 2.7 ボディ表示切替と内装メッシュ

- **ボディは表示したまま**（ボンネット・ミラー・スキン形状を見せる）。1 人称時に隠すのは車内から見えない部品のみ:
  `wheels`（tire + rim × 4 = 8）、`tail`、`reverse`、`pipe` ＝ **−11 ドローコール**。影はボディが落とすので見た目の変化なし。
  → `CarModel` に `readonly exteriorOnly: THREE.Object3D[]`（任意）を追加し、`CarView.setViewMode('chase'|'cockpit')` で `visible` を切替。
- 内装（`src/render/car/cockpitInterior.ts`、style ごとにジオメトリをキャッシュ、すべて position + normal (+color) で merge）:

| メッシュ | 内容 | マテリアル | DC |
|---|---|---|---|
| interior | ダッシュボード（ガラス下端からリップ (eyeZ+0.55, ガラス下端への視線上) まで、上面はリップの視線より下）＋アクセント色のリップ、メーターフード（運転席前、上面は視線に沿う）、A ピラー内張り ×2（ガラス面から法線方向に内側へ 0.06 m 角）、ドア上端トリム ×2（A ピラーの後ろから）＋ドアパネル。実装: ヘッダー・サンバイザー・ルームミラーは pitch を解いた結果画面外になるので作らない | `MeshLambertMaterial({ vertexColors, flatShading })`、castShadow false | 1 |
| steering | リム（Torus 低ポリ: radial 6 × tubular 16）、3 本スポーク、ハブ、12 時マーカー（スキンアクセント色） | Lambert vertexColors。`group.rotation` を回す | 1 |
| needle | タコメーター針 1 本（エンジン音の rpm 相当、なければ速度比） | MeshBasic | 1 |
| emissive | MT LED 12 個、A ピラー発光ストリップ ×2、メーター文字盤 2 枚 | `MeshBasicMaterial({ vertexColors })`、色属性を変化時のみ更新 | 1 |

- 合計 **+4 DC / 頂点 < 3,000**。chase 時は内装 `visible = false`（コスト 0）。
- ステアリング: 中心 `(eyeX, eyeY − 0.32, eyeZ + 0.43)`（コンパクト時さらに −0.04）、半径 0.17、後傾 22°。回転 `= steer × 200°`（入力そのもの → カウンターステアが見える）。
- ゴースト・MP リモート車: 1 人称時、**カメラから 2.5 m 以内の個体は `visible = false`**（GO 直後に自車と重なる PB ゴースト・同グリッドのリモート車の「車内に別の車体」状態を防ぐ）。実装: ゴーストは `Game.updateCamera`、リモート車は `MpViews` から `Game.hideRemoteNear()` で判定（GhostView は変更なし）。
- 夜（MOONRIDGE）: 内装 Lambert は暗く沈み、emissive（LED・文字盤）だけが浮かぶ → 視認性向上と雰囲気の両立。

### 2.8 スキンの反映

- ボンネット色 = 既存ボディそのもの（STREET RED の赤、REQUIEM の黒、PANDA の白フード＋ポップアップポッド）。
- 内装色は `SkinDef.cockpit` を追加（`config/skins.ts`）:

| skin | dash / pillar | アクセント（ステアリング 12 時・ダッシュ縁・ドアトリム） | メーター照明 | 個性 |
|---|---|---|---|---|
| STREET RED | `#22252b` | `#ff4d3d`（ボディ同色のステッチ・ライン） | 白 + 赤針 | スポーツハッチの赤差し |
| REQUIEM | ボディ色 | クローム `#dfe5ec` の細線 ＋ ドアトリムをカーテン色 | 淡い藤色 | 静かで上品なモノトーン |
| TOUGE PANDA | 下 `#15161a` / ドア上端 `#f3f3ef` のツートン | 白 | **80 年代風グリーン液晶 `#9cff6a`** | ボディと同じ白黒ツートン |

- MT LED の色はスキンに依らず固定（ゲーム情報の可読性優先）。メーター照明色は MT 色（青/橙/紫）と被らない色を選んでいる。
- 施錠スキンのシルエット表示はガレージ（チェイス）専用なので内装は不要。

### 2.9 ミニターボ段階インジケータ

1. **LED バー（主）**: メーターフード上端に 12 個（4 個 × 3 段）、幅 0.36 m、eye から約 −20°（実装: 2.2 の変更でダッシュ縁の視線のすぐ下＝内装帯の上端、視線の正面）。
   - 段 1 の 4 個 = 青、段 2 = 橙、段 3 = 紫。各段は `segmentFill(seg)` に応じて左から点灯（4 分割）→ **色だけでなく点灯数で段階が分かる**（色覚多様性対応）。
   - 未チャージ時は消灯（暗灰）、ドリフト外は全消灯。
   - Lv3 到達中は 4 Hz で明滅（「撃てる」合図）。
2. **A ピラー発光ストリップ（周辺視）**: 両 A ピラー内側の細いストリップを現在レベルの色で発光（強さ = 段内の fill、Lv0 は消灯）。視線を前方に保ったまま周辺視で段階が分かる＝タイヤ火花の代替。
3. **レベルアップパルス（CSS）**: `driftLevel` で画面四辺の内側グロー（`.hud-cockpit-pulse lvN`、`box-shadow: inset 0 0 48px var(--mtN)`）を 0.25 s で 0.35→0 に減衰。1 人称時のみ。WebGL コスト 0。
4. 既存 HUD MT ゲージ（下中央）と SE はそのまま残す。
- 更新は `MiniTurbo.level` と fill が変わったフレームだけ色属性を書き換え（`needsUpdate`）。

### 2.10 視点切替 UI

- **PC**: `V` キー（READY / PLAYING）。ポーズメニューに `👁 視点切替 [V]`、設定メニューに `カメラ視点: 3人称 / 1人称`（← → / Enter / タップで切替）と `スタート演出: ON / OFF`。
- **スマホ**: `.touch-top` 列の**左端**に VIEW ボタン（48×48、AUTO と同スタイル: 上段 `VIEW` 小文字、下段 `<b>3rd</b>` / `<b>1st</b>`）。並び `[VIEW][AUTO][❚❚][↺]`。
  - 親指のステア/ドリフト操作域（下部）から遠い上端で誤タップしない。運転中のみ表示（`setDriving` に連動）。
  - 幅 ≤ 700 px ではボタン 44 px・間隔 8 px に縮小し、中央上のタイマー（`.hud-top`）と重ならないこと（667×375 で確認）。
- 保存: `Settings.cameraView: 'chase' | 'cockpit'`（既定 `'chase'`）、`Settings.introCam: boolean`（既定 `true`）。`getSettings()` に enum sanitize を追加（不正値 → 既定）。`SettingsPatch` と `applySettings` に追加。`SAVE_VERSION` は据え置き。
- デバッグ: `?view=cockpit|chase`（起動時の視点を上書き、保存はしない）、`?intro=0`（イントロ無効）。DebugPanel に「イントロ再生」ボタン。

---

## 3. スタート時イントロカメラ

### 3.1 時間設計

- 尺 `T = 3 × RACE.COUNT_STEP = 1.35 s`（**総スタート時間は延ばさない**）。進行度 `u = clamp(t / T, 0, 1)`。
- `t` は ReadyState が `Game.setIntroClock(t)` で渡す（ポーズで自然に停止）。MP は `raceTime + MP_T`（共有時計 → 全員同じカメラワーク）。
- **GO（u = 1）で選択視点のライブ姿勢と完全一致**（チェイス: ブレンド重み w = 1 でライブ rig の出力そのもの、コックピット: 到着オフセット 0）。GO 後の最初のフレームで位置・向き・FOV の不連続はゼロ。

### 3.2 軌道パラメータ（3 人称行き）

車まわりの円筒座標: `φ` = 車首からの方位（0° = 真正面、180° = 真後ろ）、`σ` = 回り込む側（3.5）、`r` = 水平距離、`h` = 車の pose.y からの高さ。car-local 位置 `(σ·r·sinφ, h, r·cosφ)`。注視点 `P_front = (0, 0.65, 1.6)`（グリル）、`P_chase = (0, 0.6, 12)`（チェイスの注視点）。`S(x)` = smoothstep。

| 区間 | u | 時刻 | カウント | φ | r | h | 注視点 | vFOV |
|---|---|---|---|---|---|---|---|---|
| A: フロントマスク | 0 → 0.25 | 0.00–0.34 s | 「3」 | 25° → 38°（線形のゆっくりした回り込み） | 5.4 → 5.1 | 0.95 → 1.05 | P_front | 48° |
| B: 回り込み | 0.25 → 0.85 | 0.34–1.15 s | 「3」末〜「2」「1」 | 38° + 138°·S(b) → 176° | 5.1 + 1.9·S((b−0.45)/0.55) → 7.0 | 1.05 + 1.85·S((b−0.30)/0.70) → 2.9 | lerp(P_front, P_chase, S((b−0.40)/0.60)) | 48 + 14·S(b) → 62° |
| C: 着地ブレンド | 0.70 → 1.00 | 0.95–1.35 s | 「1」〜GO | — | — | — | — | — |

- `b = (u − 0.25) / 0.60`。C 区間は `final = blend(intro(u), chaseLive, w)`、`w = S((u − 0.70) / 0.30)`（位置 lerp・向き slerp・FOV lerp）。u = 1 で w = 1。
- 角速度: B 区間の平均 170°/s、ピーク（smoothstep の 1.5 倍）≈ 256°/s。注視点は側面通過後（b > 0.4）に前方へ移るので、回転中も被写体（車）が画面中央に留まり酔いにくい。
- 側面通過時（φ = 90°、b ≈ 0.42）の横距離 r ≈ 5.1 m → 3.5 の壁クランプ前でも全コースで壁内（MOONRIDGE 右側 3.3 m / 余裕 4.8 m）。
- 演出: A 区間は前輪の事前ステア・ヘッドライト（夜は疑似ヘッドライトプールも）が映る。エンジン空吹かし（既存 `revving`）と合わせて「スタート前の緊張感」。

### 3.3 1 人称行き

| 区間 | u | 時刻 | 内容 |
|---|---|---|---|
| A | 0 → 0.25 | 0.00–0.34 s | 3 人称行きと同じ |
| B′ | 0.25 → 0.78 | 0.34–1.05 s | φ 38° → 165°（実装: 170° ではピーク角速度が 277°/s で 270°/s を超えたため）、r 5.1 → 4.8、h 1.05 → 2.0（チェイスより近く低い「後方斜め上」へ）、注視点 → P_chase、vFOV 48 → 56° |
| X: 切替 | u = 0.78 | 1.05 s | **スナップショット・クロスフェード開始**（下記） |
| D: 車内到着 | 0.78 → 0.96 | 1.05–1.30 s | コックピットカメラに到着オフセット `Δ = (0, +0.06, −0.30)` car-local・`FOV +6°` を easeOutCubic で 0 へ（シートに「すっと収まる」） |
| 静止 | 0.96 → 1.0 | 1.30–1.35 s | 完全な 1 人称姿勢で GO |

**スナップショット・クロスフェード（チラつき・貫通対策）**
1. 切替フレームで、まず**切替前のカメラ（車外・ボディ表示・内装非表示）でシーンを半解像度 RenderTarget に 1 回描画**。
2. 同フレームで `CarView.setViewMode('cockpit')`（内装表示・外装部品非表示）、カメラをコックピットへ。
3. 通常描画の後、オーバーレイでスナップショットを全画面クアッドとして描き、不透明度 1 → 0 を 0.18 s（easeOutQuad、1.05–1.23 s）。
- カメラがボディを通過するフレームは**一度も描かれない**（メッシュ切替とカメラ移動は同一フレーム、その瞬間の画はスナップショットで覆われる）。両画とも前方向きなので道路・空の構図がほぼ一致し、「車体がすっと消えて車内に入る」見え方になる。
- 到着オフセット `(0, +0.06, −0.30)` は車室内（ルーフ下 ≥ 0.1 m、後席側）に収まる値。車外（ルーフ上）からの寄りは屋根の表面が映るため不可。
- コスト: 切替フレームに 1 回の追加描画（半解像度）＋ 0.18 s のフルスクリーンクアッド 1 枚。RT は実装では `Game.warmup` で確保（シェーダも 1 人称メッシュ込みで事前コンパイル）し、切替の瞬間に確保しない。
- 同じ仕組みを PLAYING 中の V 切替（0.12 s）と FINISH 時の cockpit → chase に使う。

### 3.4 リトライ・MP・ボット・その他の挙動

| ケース | 挙動 |
|---|---|
| コース選択 / 次のコース / タイトルから開始 | フル版 |
| リトライ（R / ↺ / WRECKED タップ / ボット自動リトライ）で**同一コース連続** | **短縮版**（Q3）: A 区間を省き、φ 70°（斜め横）から開始して B 区間の後半のみを 1.35 s で再生（角速度は下がる）。総時間は同じ 1.35 s |
| `introCam = false` / `?intro=0` | 従来どおり `snap` → 選択視点で静止したまま 3·2·1 |
| READY 中のポーズ | u が止まり、カメラも止まる。再開で続きから |
| READY 中に V | 実装: 経路を新しい目標で引き直し、0.12 s のスナップショット・クロスフェードで切り替える（経路ブレンドは行わない）。ポーズ中の V も同じく即時適用＋フェード |
| MP 通常開始 | u を共有時計から計算 → 全員同期。READY 突入〜カウント表示までの約 3.6 s は長尺プレロール（Q5 = A）: φ 10° → 38°、r 6.0 → 5.1 をゆっくり、最後の 1.35 s はソロと同じ |
| MP 遅刻参加（READY 入りの時点で u ≥ 1） | イントロなしで選択視点へ snap |
| MP のリモート車 | 同グリッドに重なるため、イントロ中（u < 0.90）は自車から `NEAR_HIDE` 内のリモート車を非表示、以降は既存処理（`MP_NEAR_OPACITY`）へ即時に戻す（実装: 0.1 s の戻しは省略。GO 前でカメラは後方にあるため目立たない） |
| `?bot=1` | 通常どおり再生（描画のみ・sim 非依存なので決定性に影響なし）。自動リトライは短縮版 |
| タイトル / LOBBY デモ | イントロなし（READY を通らない） |
| debug テレポート | `director.snap()`（イントロ中なら打ち切り） |
| 暴走族（retry 時 spawn） | READY 中は静止。3.5 の障害物チェックに含める |

### 3.5 壁・地形・他車との干渉回避（特に MOONRIDGE PASS）

READY 中は自車・一般車・暴走族とも静止している → **イントロ開始時に経路を一度だけ検証・補正し、補正済みの固定経路を再生**する（毎フレームの補正による揺れなし、テストで全コース検証可能）。

1. **回り込み側 σ の選択**: `roomL = d0 − wallLeft(s0)`、`roomR = wallRight(s0) − d0`。`σ = roomR ≥ roomL ? 右 : 左`。
   - MOONRIDGE（d0 = −1.8, 半幅 5.6）→ 右 7.4 m vs 左 3.8 m → **右回り**。BAYSIDE / MIDTOWN（中央車線）→ 同値 → 右（既定）。SKYLINE → 右。
   - A 区間の「斜め前」も同じ側から撮る。
2. **事前サンプリング**: u を 24 点（+ 端点）で評価し、各点のワールド位置を `track.project` で (s, d) に変換。
3. **横クランプ（壁）**: `d ∈ [wallLeft(s) + M, wallRight(s) − M]`、`M = 0.8 m`（ガードレール厚 + near 面 + 余裕）。外れた点は**半径 r を縮めて**内側へ（位置をずらすのではなく被写体との関係を保つ）。縮小率 `k_i = 必要 r / 元 r`。
   - 実装（`fitK`）: 壁・障害物距離は k に対して単調とは限らないので、`MIN_K = 0.3` から上へ 0.02 刻みで走査し「[MIN_K, k] がすべて条件を満たす最大の k」を二分法で詰める。
4. **高さ（路面・地形・視線）**: 各点に `clearCamera(cam, car, surface, ground, INTRO.MIN_CLEAR = 0.6, CAMERA.clearance)` を適用（MOONRIDGE は地形 ground・視線チェックあり、都市コースは路面のみ）。持ち上げ量 `lift_i` を記録。`MAX_LIFT` 超過時の寄せも既存ロジックに任せる。
   - MOONRIDGE は下り −3.3%: 正面 5 m 先の路面は車より ~0.17 m 低いので、h 0.95 は路面上 ~1.1 m（≥ 0.6 OK）。切土側の地形は壁外なので 3. のクランプで通常は触れない。
5. **障害物（一般車・暴走族・ゴーストなし）**: 各点から半径 `INTRO.OBSTACLE_CLEAR = 3.0 m` 内に車体中心がある場合、その点の r を縮める（MP リモート車は透明化で対応するので対象外）。
6. **平滑化**（実装）: `k_i` には近傍 **min**-filter（窓 ±4 点 = `SMOOTH_WIN`、縮める側を優先）→ 3 点移動平均を 3 回、`lift_i` は max-filter → 同じ平均 → 再生時は u で線形補間。平滑化後に `checkPlan` で全条件を再検証。急な寄り/持ち上げを起こさない（隣接比 ≤ 1.25）。
7. **フォールバック**: 補正後も条件を満たさない点が残れば（極端な地形・デバッグ配置等）、その回はイントロを**チェイス後方の短いドリー（φ 150° → 180°）だけに縮退**。
- 立体交差（SKYLINE の Stacking）: カメラ高さ ≤ 2.9 m なので上層デッキの下面には届かない（テストで上層との距離 ≥ 1 m を確認）。
- 一般車は `SAFE_AHEAD 120 m` 以内に置かれないため通常は 5. に該当しない（テストで 4 コース × 20 シードを確認）。

---

## 4. モジュール構成

```
CameraDirector (新, src/camera)         … Game が保持。視点選択・イントロ再生とブレンド・遷移を統括
 ├─ CameraRig (既存: チェイス)            … 変更最小: floorScale を追加（毎フレーム更新し、ブレンド先として使う）
 ├─ CockpitCam (新)                      … eye 追従・視線追従・安定化・頭部ばね
 └─ ViewFade (新, render/fx)             … スナップショット RT とフェードクアッド（Game が保持、director は capture フック経由）
（実装: IntroCam は CameraDirector に統合）
純粋 TS（three 非依存、テスト対象）:
 ├─ camera/cockpitLook.ts                … cockpitGaze, horizon 安定化, headSpring, cockpitLayout(aspect, viewportH)
 └─ camera/introPath.ts                  … キーフレーム評価, 側選択, 壁クランプ, 平滑化, retry 短縮版の時間写像
```
- `Game` から `cameraRig` 直接参照（settings / freeze / snap / debug 表示）は `CameraDirector` 経由に置き換え。`director.chase` で既存 rig にもアクセス可能にして影響範囲を限定。
- 描画順は現状維持: `carView.sync → cockpitView.sync → director.update → renderer.render（+ ViewFade overlay）`。

---

## 5. 変更・新規ファイル一覧

### 新規
| ファイル | 内容 |
|---|---|
| `src/config/cockpit.ts` | eye（style 別）、FOV/レイアウトプロファイル、視線追従係数、安定化率、シェイク倍率、頭部ばね、ステアリング比、LED 配置、近接非表示距離、フェード時間 |
| `src/config/introCam.ts` | T の定義（`3 × COUNT_STEP` を参照）、キーフレーム、ブレンド区間、MIN_CLEAR / 壁マージン / 障害物半径、サンプル数、短縮版・MP プレロール設定 |
| `src/camera/cockpitLook.ts` | 純粋: 視線追従・安定化・頭部ばね・レイアウト計算 |
| `src/camera/introPath.ts` | 純粋: 経路評価・側選択・クランプ・平滑化 |
| `src/camera/CockpitCam.ts` | three: eye 計算・姿勢適用・FOV |
| `src/camera/CameraDirector.ts` | 視点モード・状態別ルール・遷移・設定反映・イントロ再生とブレンド |
| `src/render/car/cockpitInterior.ts` | 内装ジオメトリ生成（style 別キャッシュ、スキン色は頂点色） |
| `src/render/CockpitView.ts` | 内装の body への付け替え（setSkin 追従）、ステアリング・針・LED 更新、近接ゴースト非表示 |
| `src/render/fx/ViewFade.ts` | 半解像度 RT スナップショット＋フェードクアッド |
| `tests/cockpitLook.test.ts` / `tests/introPath.test.ts` / `tests/cameraDirector.test.ts` / `tests/introCourses.test.ts` / `tests/cockpitInterior.test.ts` | 6 章 |

### 変更
| ファイル | 変更点 |
|---|---|
| `src/core/Game.ts` | `CameraDirector` 導入、V キー処理、`setIntroClock` / `beginIntro`、retry 種別（full/short）の受け渡し、crash/courseOut/FINISH 時の視点ルール、ゴースト/リモートの近接非表示、`?view` `?intro`、`surfaceY` を `trackSurfaceAt` に共通化 |
| `src/states/ReadyState.ts` | イントロ時計の受け渡し（ソロ: t、MP: raceTime 基準）、遅刻参加時のイントロ無効化 |
| `src/camera/CameraRig.ts` | `floorScale`（1 人称時の speed/scrape シェイク下限 ×0.5）のみ。3 人称の挙動は変更なし |
| `src/render/CarView.ts` | `setViewMode()`、setSkin 時のフック（CockpitView 付け替え）、body の加減速/ロール値の公開 |
| `src/render/car/CarMesh.ts` / `proceduralCar.ts` | `CarModel.exteriorOnly`（wheels / tail / reverse / pipe）を追加 |
| `src/render/Renderer.ts` | overlay を複数パス対応（スピードライン + ViewFade）、RT の warmup |
| `src/online/mp/MpViews.ts` | 1 人称近接非表示、イントロ中のリモート非表示（`Game.hideRemoteNear`） |
| `src/config/skins.ts` / `src/config/palette.ts` | `SkinDef.cockpit` 色、内装基本色 |
| `src/save/SaveStore.ts` | `cameraView`（enum sanitize）、`introCam` |
| `src/core/settingsApply.ts` | 上記 2 項目の適用先 |
| `src/ui/SettingsMenu.ts` | 「カメラ視点」（choice 行）・「スタート演出」行 |
| `src/ui/PauseMenu.ts` | 「👁 視点切替 [V]」 |
| `src/ui/TouchControls.ts` / `src/ui/styles.css` | VIEW ボタン、狭幅時のボタン縮小、`.hud-cockpit-pulse` |
| `src/ui/Hud.ts` | 1 人称時の MT レベルアップパルス |
| `src/main.ts` / `src/debug/DebugPanel.ts` | `?view` / `?intro`、イントロ再生ボタン |
| `tests/settings.test.ts` | Settings の追加項目 |

`src/physics/` `src/gameplay/` は**変更なし**（カメラ・描画のみ、sim の決定性に無関係）。

---

## 6. テスト計画

### 6.1 単体（Vitest、WebGL なし）
- **cockpitLook**
  - グリップ直進で δ → 0、40° スライド・30 m/s で δ ≈ 0.6 × 40°（±道路項）、|δ| ≤ 38°。
  - 2 m/s 以下・後退・|β| > 130°（スピン）で δ → 0 に戻る。1 フレームの変化量 ≤ 150°/s × dt（ジッタなし）。
  - 安定化: bank 10° → カメラロール 3.5°、body roll 0.1 rad → 0.03 rad。
  - 頭部ばね: 最大 sev の land / contact / boost を同時に入れても |Δ| ≤ 0.08 m、1 s 後に 1 mm 以下へ収束。
  - レイアウト: 667×375 / 844×390 / 932×430 / 1280×720 / 1920×1080 / 1024×768 で内装占有 15–21%（≤430px）/ ≤ 27%、水平線 44–50%、vFOV が 50–66°。
- **cockpitInterior**: 3 style で eye がルーフ下 ≥ 0.1 m・ガラス面後方 ≥ 0.25 m・ステアリング後方 ≥ 0.35 m。内装の全頂点が車室内（車幅内・床上・ルーフ下・ガラスの内側）、正面 ±20° でダッシュ縁の視線より上に出ない。メッシュ数 = 4、1 人称でドローコール −7。スキン色、LED の色＋点灯数、Lv3 の 4 Hz 明滅。
- **introPath**
  - u = 0 で φ = 25°、u = 0.25 で 38°、B 区間で φ 単調増加、ピーク角速度 ≤ 270°/s。
  - 3 人称行き: u = 1 で最終姿勢 = チェイス目標（位置誤差 < 1e-6）。1 人称行き: u ≥ 0.96 で到着オフセット 0。
  - 側選択: d0 = −1.8・半幅 5.6 → 右、d0 = 0 → 右（既定）、ミラー入力で左。
  - クランプ: 人工的な狭路（半幅 3.0）で全サンプルが壁 − 0.8 m 内、r 縮小が平滑（隣接点の比 ≤ 1.25）。
  - 短縮版の時間写像: 総時間 1.35 s、開始 φ = 70°。
- **cameraDirector**（three の数学のみ、`cameraFx.test.ts` と同様）
  - READY 開始 → u に追従 → GO フレームの camera 姿勢が chase.snap 後の update 結果と一致（3 人称）、CockpitCam 出力と一致（1 人称）。
  - ポーズ（u 停止）中にカメラが動かない。MP 遅刻参加でイントロなし。`introCam=false` でイントロなし。
  - crash / courseOut（cockpit）→ チェイスへカット、courseOut は freeze 状態。FINISH → チェイスへフェード。
  - READY 中の V で目標が切り替わり、GO 時に新しい視点に一致。
- **saveStore / settings**: `cameraView` 不正値（`'fpv'`, 1, null）→ `'chase'`、未設定 → `'chase'`、`introCam` 既定 true、`applySettings` が director に反映。
- **menus**: 設定メニューに 2 行、ポーズメニューに視点切替。

### 6.2 コース統合（`tests/introCourses.test.ts`、実 Track + MOONRIDGE は `buildTougeTerrain` の heightAt）
- 4 コース × (3 人称行き / 1 人称行き / 短縮版) で、補正後の全サンプルが
  ① 壁 − 0.8 m 以内、② 路面 + 0.6 m 以上、③ MOONRIDGE は地形 + 0.6 m 以上かつ車への視線が地形 + 0.4 m 以上、④ SKYLINE は上層デッキとの距離 ≥ 1 m。
- 4 コース × 20 シード × 暴走族 on で、READY 時の一般車・暴走族がイントロ経路から 3 m 以上離れている（= 5. の補正が通常は発動しない）ことを確認。
- フォールバック（縮退）が 4 コースの通常グリッドでは発動しないこと。

### 6.3 手動確認（`npm run dev`）
- `?course=1..4` × `?view=chase|cockpit`: イントロが「3」でフロントマスク、GO でピタリ。1 人称行きでチラつき・ボディ貫通・内装のちらつきがない。
- `?course=4`（MOONRIDGE）: 右回りで壁・切土に寄らない、夜のヘッドライトと LED が映える。ヘアピンでドリフトしたとき出口が見える（視線追従）。
- `?bot=1`: ボットの自動リトライで短縮版。`?debug=1` で fov / δ / u を debug 表示に追加して確認。
- `?online=mock` の MP: 全員の開始カメラ同期、リモート車がイントロに重ならない。
- DevTools のモバイル横画面 667×375 / 844×390 / 932×430: 内装が前方を潰さない、VIEW ボタンがタイマー・AUTO と重ならない、タッチ操作の邪魔にならない。
- 性能: `?debug=1` の draw calls が 1 人称で chase 比 −7 前後、スマホ実機で切替時にフレーム落ちが目立たないこと。
- `npm test` / `npm run build` が通ること。

---

## 7. 実装前の確認事項（**決定済み: Q1–Q5 すべて A**）

> Q1 A: 1.35 s 内に収める ／ Q2 A: 0.18 s スナップショット・クロスフェード ／ Q3 A: リトライは短縮版 ／ Q4 A: 右ハンドル ／ Q5 A: MP は約 3.6 s の長尺同期プレロール。以下は検討時の選択肢（記録として残す）。

**Q1. イントロの尺**
- **A（推奨）**: 既存カウントダウン 1.35 s 内に収める。回り込みはやや速い「スッ」系（ピーク約 256°/s）。総時間は不変。
- B: コース選択などからの**初回のみ** +1.2 s のプレロールを足し、ゆったり回る（リトライは 1.35 s のまま）。
- C: カウントダウン 1 段を 0.45 → 0.60 s に延ばす（全スタートが 1.8 s に。タイムアタックのテンポは少し落ちる）。

**Q2. 1 人称へ入る遷移方式**
- **A（推奨）**: スナップショット・クロスフェード 0.18 s（貫通フレームが原理的に出ない、追加コストは 1 フレームの半解像度描画のみ）。
- B: 白フラッシュ／ズームブラーで一瞬隠して切替（DOM のみで最軽量、演出はやや派手）。
- C: カメラが実際にサイドウィンドウから車内へ入る（最もシームレスに見えるが、メッシュ切替タイミングの調整が難しく破綻リスク高）。

**Q3. リトライ時のイントロ**
- **A（推奨）**: 同一コース連続リトライは短縮版（斜め横から後方／車内へ回り込む後半のみ、尺は同じ 1.35 s）。
- B: 毎回フル版。
- C: リトライ時はイントロなし（従来どおり即スナップ）。

**Q4. 運転席の位置（アイポイント x）**
- **A（推奨）**: 右ハンドル（x = −0.36。和製ホットハッチ／峠の雰囲気。右 A ピラーが近い）。
- B: 左ハンドル（x = +0.36）。
- C: センター着座（x = 0。左右対称でドリフトの視線追従が左右同じ見え方、リアリティは下がる）。

**Q5. マルチプレイでカウントダウン表示前の約 3.6 s（START→GO 5 s のうち）**
- **A（推奨）**: 正面ショットからゆっくり回る長尺のプレロールに使う（共有時計で全員同期、最後の 1.35 s はソロと同じ動き）。
- B: その間はチェイス（または選択視点）で静止し、最後の 1.35 s だけソロと同じイントロ。

---

## 8. 実装時の設計変更まとめ

| 項目 | 設計 | 実装 |
|---|---|---|
| eye 位置・ピッチ（2.2–2.3） | z −0.30 前後、固定ピッチ −2.5° / −1.5° | eye を前へ（ガラス下端 ≈ −20°）、ダッシュ縁を視線上に置き、ピッチは内装占有 23% / 18% から画面ごとに解く。コンパクト時 vFOV ≤ 58° |
| 内装（2.7） | ヘッダー・サンバイザー・ルームミラーあり | 画面外になるため省略。LED は約 −20° |
| B′ の終端 φ（3.3） | 170° | 165°（角速度 ≤ 270°/s） |
| 経路補正（3.5） | max-filter ±2 → 3 点平均 | fitK を MIN_K から上へ走査、min-filter ±4 → 3 点平均 ×3、checkPlan で再検証 |
| READY 中の V（3.4） | 0.15 s の経路ブレンド | 経路を引き直して 0.12 s クロスフェード（ポーズ中も即時適用） |
| MP リモート車（3.4） | u ≥ 0.9 で 0.1 s かけて戻す | u ≥ 0.9 で即時に戻す |
| モジュール（4） | IntroCam.ts を分離 | CameraDirector に統合 |
| ViewFade の RT（3.3） | cockpit 選択時に確保 | warmup で確保 |
| シェイク下限 ×0.5（2.6） | — | `CameraRig.floorScale` |
| ホップ（2.6） | — | 1 人称では車体ホップ 0（eye・内装とも不動） |
