# 限界ドリフト・ミリ単位パーキング 詳細仕様書（SPEC）

> 版: v0.2（2026-12-11 部分改訂） / 対象: Webブラウザ（PC・キーボード主体、ゲームパッドは Phase 4）
> 本書の数値はすべて **初期値**。`src/config/*.ts` に集約し、デバッグパネルから実行時に調整できること。

### 改訂履歴
| 版 | 内容 |
|---|---|
| v0.1 | 初版（実装着手前） |
| v0.2 | プレイテストで「まっすぐ進んでブレーキで止めるだけになり、ドリフトが主役になっていない」と判明したため、ドリフトを主役にする部分改訂。①**ドリフト・フィニッシュ**（3.9）：停車直前のドリフトが S/GOD の条件。不成立ならランク上限A（3.6）、ドリフト駐車でボーナスとスコア×1.25（3.7）。HUD に `DRIFT READY!`（7.1）、リザルトに `NO DRIFT`（7.2）を表示。②**Stage 1 を「T字路・横滑り縦列」に刷新**（6.2/6.3）。路面に目安ペイントを追加（6.1/6.4）。③**サイドブレーキ物理**：回転速度を指定する方式に変更、真横スライドと減速を追加（2.2/2.3）。カメラはスライド中に進行方向を見る（5.3）。④最小限の**衝突**（2.4）と **lil-gui デバッグパネル**を前倒しで実装。 |

---

## 0. 技術スタックと要件からの変更提案

| 項目 | 採用 | 理由 |
|---|---|---|
| 言語/ビルド | TypeScript (strict) + Vite | 要件どおり |
| 3D | **Three.js（素の命令型）** ※R3F は不採用 | ヒットストップ／タイムスケール／固定タイムステップを1本のゲームループで厳密に制御したい。Reactの再レンダリングを挟むと即リトライ（1フレーム以内リセット）とフレーム制御が複雑化するため |
| 物理 | **自作アーケード車両物理（2D平面＋落下時のみY）** | 物理エンジン不使用。決定論的・テスト可能・チューニング容易 |
| 衝突 | 自作 OBB（2D SAT） | 障害物は全て矩形/円で近似できる |
| UI | DOM + CSS オーバーレイ | 文字の鮮明さ、実装コスト。キャンバス描画はしない |
| サウンド | Web Audio API プロシージャル | 要件どおり。外部音源ゼロ |
| テスト | **Vitest**（追加提案） | 物理・判定・スコアを純粋関数として単体テスト |
| デバッグ | **lil-gui**（devDependency、追加提案） | `?debug=1` でパラメータ調整パネル |
| 保存 | localStorage | 自己ベスト・ゴースト |

### 共通規約
- **単位**: 1 unit = 1 m、角度は内部 rad／表示 deg、時間は s。
- **座標系**: Three.js 標準（Y-up・右手系）。地面は XZ 平面。
- **ヨー角 θ**: `object.rotation.y` と一致。`forward = (sinθ, 0, cosθ)`、`right = (-cosθ, 0, sinθ)`。
- **ステア入力**: `+1 = 右`。右旋回で θ は減少する。
- **数値精度**: ロジックは JS number（float64）で保持し、Three の Object3D へは描画時のみ反映。mm 表示は float64 の値から計算する。
- **ロジックとレンダリングの分離**: `physics/` `gameplay/` は Three.js に依存しない純粋 TS（Vitest でテスト可能）。

---

## 1. ゲームループと状態遷移

### 1.1 ループ構造
```
requestAnimationFrame(realNow):
  realDt = min(realNow - prev, 0.1)              // タブ復帰時の暴走防止
  timeFx.update(realDt)                           // ヒットストップ/スロー制御（実時間で進む）
  simDt = realDt * timeFx.timeScale
  accumulator += simDt
  while accumulator >= FIXED_DT:                  // FIXED_DT = 1/120 s
      input.sample(); state.fixedUpdate(FIXED_DT); accumulator -= FIXED_DT
  alpha = accumulator / FIXED_DT
  state.update(realDt, simDt)                     // カメラ/パーティクル/UI
  render(alpha)                                   // 前回と今回の物理状態を alpha 補間
```
- 1フレームの最大サブステップ数 = 8（超過分は破棄）。
- カメラ・シェイク・UI演出は **実時間（realDt）**、パーティクル・スキッド・車両は **ゲーム時間（simDt）** で進める。これによりスロー中も演出カメラは滑らかに動き、煙はスローで漂う。

### 1.2 状態一覧

| 状態 | 内容 | 入力 | 遷移 |
|---|---|---|---|
| `BOOT` | アセット生成（全プロシージャル）、AudioContext生成（suspended） | - | 完了→`TITLE` |
| `TITLE` | タイトル表示、背景でデモ走行（Phase 4） | 任意キー: AudioContext.resume() | →`STAGE_SELECT`（MVPでは直接 `READY`） |
| `STAGE_SELECT` | ステージ一覧＋自己ベスト表示（Phase 4） | ←→/Enter | →`READY` |
| `READY` | カメラをチェイス位置へスナップ。カウントダウン「3・2・1・GO」各0.45s（計1.8s）。車両は初速 `v0` を保持したまま静止表示 | ステアのみ可（GO時の向きプリセット用、ステア値は保持） | GO→`PLAYING` |
| `PLAYING` | 物理更新、タイマー加算、停車判定 | 全操作 | 停車確定→`JUDGING` / 時間切れ・落下→`FAIL` / Esc→`PAUSED` |
| `PAUSED` | timeScale=0、ポーズメニュー | Esc:再開 R:リトライ Q:タイトル | |
| `JUDGING` | 0フレーム状態。`ParkingJudge` と `Scoring` を実行しランク確定 | - | GOD→`HITSTOP` / S→`HITSTOP`(短) / A以下→`SHOWCASE` |
| `HITSTOP` | timeScale=0 で静止（GOD:120ms / S:60ms 実時間） | R（スキップしてリトライ） | GOD→`SLOWMO` / S→`SHOWCASE` |
| `SLOWMO` | GOD専用。timeScale=0.15 で1.2s保持→0.4sで1.0へ復帰。ビューティーカメラ移行 | R / Enter（スキップ） | →`RESULT` |
| `SHOWCASE` | 停車余韻 0.6s（S は 0.8s）。演出カメラへ寄る | R / Enter（スキップ） | →`RESULT` |
| `FAIL` | 失敗演出 0.8s（TIME UP / COURSE OUT） | R | →`RESULT`（失敗表示） |
| `RESULT` | リザルトUI表示、自己ベスト・ゴースト保存 | R:リトライ Enter:次ステージ Esc:タイトル | |

### 1.3 即リトライ（Instant Retry）
- `R` は `TITLE` / `STAGE_SELECT` 以外の **全状態** で即時受付。押下フレーム内で以下を実行し、次フレームから `READY` 開始：
  1. `CarState` を `stage.start` に再初期化（速度 `v0`、ヨーレート0、ステア0）
  2. タイマー・ドリフト統計・接触カウント・StopDetector をリセット
  3. スキッドマーク: リングバッファの `count = 0`（ジオメトリ再生成しない）
  4. パーティクル: プール全要素を非アクティブ化
  5. `timeFx.reset()`（timeScale=1）、シェイクtrauma=0、カメラを**補間なしスナップ**
  6. 倒れたパイロン等の動的オブジェクトを初期姿勢へ
  7. ゴースト再生を先頭へ、記録バッファをクリア
- ステージの静的メッシュは破棄しない（ステージ切替時のみ再構築。構築済みステージは `Map<stageId, Group>` でキャッシュ）。
- 完了条件: R押下からREADY表示まで **1フレーム（≤16.7ms）**、GC が走るような new を行わない。

### 1.4 停車確定（PLAYING → JUDGING の条件）
以下を**すべて**満たした物理ステップで確定（追加の待ち時間なし＝「止まった瞬間」がヒットストップの瞬間）:
```
|v| < STOP_SPEED (0.05 m/s)
|ω| < STOP_YAW (1.0 deg/s)
throttle == 0 かつ reverse入力 == 0        // アクセルを離している＝コミットの意思
insideRatio >= JUDGE_MIN_INSIDE (0.5)       // 枠に半分以上入っている
```
- 確定時に `v = 0, ω = 0` にスナップ。**スナップの直前に**、ドリフト・フィニッシュ（3.9）を評価して `RunSession.finish` に保存する。
- `insideRatio < 0.5` で停止した場合は判定せずプレイ続行（HUDに「枠に入れよう」ヒント）。
- （v0.2）スライド中はフットブレーキを押し続けてもバックに入らない（2.3）。横滑りで止まった瞬間にブレーキを踏んでいても、そのまま確定する。
- コンセプトは「一発で滑り込む」ため、枠内でアクセルを離して止まった時点で確定する（切り返しによる微調整はできない）。
- 設定 `commitMode: 'auto' | 'manual'`（Phase 4）。`manual` は停止中に Enter で確定する練習用モード。

### 1.5 失敗条件
| 条件 | 判定 |
|---|---|
| TIME UP | `elapsed >= stage.timeLimit` |
| COURSE OUT | 車両中心がフロア多角形外（屋上）→ `FALLING`（重力9.8m/s²、ピッチ回転）0.8s後に FAIL |
| 場外 | 車両中心がステージ境界AABB外 |

---

## 2. 操作系とアーケードドリフト物理

### 2.1 入力マッピング

| 操作 | キーボード | ゲームパッド(Phase4) |
|---|---|---|
| アクセル | W / ↑ | RT |
| ブレーキ／バック | S / ↓ | LT |
| ステア | A D / ← → | 左スティックX（デッドゾーン0.12） |
| サイドブレーキ | Space | A / × |
| 即リトライ | R | Y / △ |
| 決定・次へ | Enter | Start |
| ポーズ／戻る | Esc | Back |
| ミュート | M | - |
| カメラ切替（チェイス/高め） | C | RB |

**キーボードのアナログ化**（デジタル入力をなめらかに）:
```
throttle: 0→1 を 0.15s で上昇、離すと 0.08s で 0
brake:    0→1 を 0.10s、離すと 0.05s
steer:    目標値へ 4.0/s で接近（0→1 = 0.25s）、中立復帰は 6.0/s、逆方向入力時は 8.0/s
```

### 2.2 車両パラメータ（`src/config/tuning.ts`）

| 名前 | 値 | 説明 |
|---|---|---|
| `CAR_LENGTH` | 4.2 m | 全長（判定用フットプリント） |
| `CAR_WIDTH` | 1.8 m | 全幅 |
| `WHEELBASE` | 2.6 m | |
| `MAX_SPEED_FWD` | 28 m/s（≈100km/h） | |
| `MAX_SPEED_REV` | 7 m/s | |
| `ENGINE_ACCEL` | 14 m/s² | 0速度時。`accel = ENGINE_ACCEL * (1 - (vF/MAX_SPEED_FWD)^2)` |
| `REVERSE_ACCEL` | 7 m/s² | |
| `REVERSE_ENGAGE_DELAY` | 0.25 s | 停止状態でブレーキをこの時間保持するとバックに入る（ブレーキで止めた瞬間に後退せず、停車確定を妨げない） |
| `BRAKE_DECEL_HIGH` | 22 m/s² | vF ≥ 4 m/s |
| `BRAKE_DECEL_LOW` | 9 m/s² | vF → 0。`lerp(LOW, HIGH, clamp(vF/4))`（**精密停車アシスト**） |
| `ROLL_DRAG` | 0.6 m/s² | 常時 |
| `AIR_DRAG` | 0.0025 /m | `decel = AIR_DRAG * v²` |
| `LOW_SPEED_FRICTION` | 3.0 m/s² | 無入力かつ |v|<0.3 m/s 時の追加減速（惰性停止を早める） |
| `STEER_MAX_LOW` | 32° | v=0 時の最大舵角 |
| `STEER_MAX_HIGH` | 12° | v=MAX 時。`δmax = lerp(LOW, HIGH, clamp(|vF|/MAX_SPEED_FWD))` |
| `YAW_RESPONSE_GRIP` | 10 /s | ヨーレート追従係数 |
| `YAW_RESPONSE_DRIFT` | 4 /s | |
| `LAT_GRIP` | 12 /s | 横速度減衰率（グリップ時） |
| `LAT_GRIP_LOWSPEED` | 20 /s | |v|<2 m/s の時（低速で滑らない） |
| `LAT_DRIFT` | 1.2 /s | ドリフト時 |
| `LAT_HANDBRAKE` | 0.6 /s | サイドブレーキ保持中 |
| `HANDBRAKE_DECEL` | 4 m/s² | 走行中。低速(<3m/s)では 10 m/s²（ブレーキ代わり） |
| `HANDBRAKE_YAW_GAIN` | 1.6 | （v0.2）低速グリップ時のヨー上限（キネマティック上限）の、サイド中の倍率 |
| `HANDBRAKE_YAW_RATE` | 180 °/s | （v0.2）サイド中にステアを全開にしたときの回転速度。速度が `HANDBRAKE_YAW_SPEED` 以上で最大になる。キーを 0.5s 押すと約90°、1s 強で180° |
| `HANDBRAKE_YAW_SPEED` | 8 m/s | （v0.2）これ未満では回転速度が速度に比例して落ちる（遅いほど微調整しやすい） |
| `HANDBRAKE_YAW_RESPONSE` | 12 /s | （v0.2）サイド中のヨー追従係数。ステアを離したあとの回り過ぎ量を決める（キー入力の戻りを含め約30°） |
| `SLIDE_DECEL` | 5 m/s² | （v0.2）サイド中の横滑りに一定の減速をかける。真横スライドが一定の距離で止まる |
| `SLIDE_BRAKE_DECEL` | 9 m/s² | （v0.2）スライド中（サイド中またはドリフト中）にフットブレーキを踏んだときの横方向の追加減速。スライド距離の補正に使う |
| `REVERSE_MAX_SLIDE` | 0.5 m/s | （v0.2）速度がこれ以上ある間はバックに入らない（真横スライド中は vF≈0 でも後退させない） |
| `DRIFT_STEER_GAIN` | 1.4 | ドリフト中の目標ヨーレート倍率 |
| `DRIFT_ALIGN` | 2.0 /s | ドリフト中、車体の向きを進行方向へ戻す自己復元。ステア量でドリフト角が決まる操作感にする |
| `DRIFT_ENTER_SLIP` | 12° | |
| `DRIFT_ENTER_SPEED` | 8 m/s | |
| `DRIFT_EXIT_SLIP` | 5° | この値未満が 0.15s 続くと終了 |
| `GRIP_RECOVERY_TIME` | 0.35 s | ドリフト→グリップの摩擦係数補間時間 |
| `DRIFT_MOMENTUM_TRANSFER` | 0.25 | 横速度減衰分のうち前進速度へ変換する割合（ドリフト中のみ。v0.2：サイド中は 0） |
| `MAX_SLIP` | 70° | スリップ角上限（スピン防止）。v0.2：ドリフト中のみ適用 |
| `MAX_SLIP_HANDBRAKE` | 90° | （v0.2）サイド中のスリップ角上限。90°＝制限なしで、真横スライドを許す |
| `COLLISION_RESTITUTION` | 0.2 | （v0.2）衝突の反発係数 e（2.4） |
| `COLLISION_FRICTION` | 0.85 | （v0.2）衝突時に残す接線速度の割合（2.4） |
| `CONTACT_SPEED` | 1.5 m/s | （v0.2）これを超える衝突を「接触」として数える（2.4） |

> v0.2 の調整意図：「高速進入 → Space＋ステアで90〜180°向きを変える → 横滑りしながら減速して枠内で静止」を狙って決められるようにする。18 m/s で走ってきてガイド線でサイドを引くと、約 0.55s キーを押して約90°回り、約13m 横滑りして止まる（フットブレーキで約3割短くできる）。`?debug=1` のパネルで実行中に調整できる。

### 2.3 物理更新（1ステップ、dt=1/120）
状態: `pos(x,z)`, `θ`, `vel(x,z)`（ワールド）, `ω`, `steer`, `isDrifting`, `gripBlend(0..1)`。
```
f = (sinθ, cosθ), r = (-cosθ, sinθ)                 // XZ 2D
vF = vel·f, vL = vel·r, speed = |vel|
β  = atan2(vL, max(|vF|, 0.5))                       // スリップ角

// 1. 縦方向
if throttle>0:              vF += ENGINE_ACCEL*(1-(vF/MAX)^2)*throttle*dt
if brake>0:
   if !reverse && (vF > 0.05 || speed > REVERSE_MAX_SLIDE):
                            vF -= brakeDecel(vF)*brake*dt（0を跨いだら0にクランプ）   // 横滑り中もバックに入らない
   else:                    停止後 REVERSE_ENGAGE_DELAY 経過で vF -= REVERSE_ACCEL*brake*dt（下限 -MAX_SPEED_REV）
vF -= sign(vF)*(ROLL_DRAG + AIR_DRAG*vF²)*dt（0を跨がない）
if handbrake:               vF -= sign(vF)*hbDecel*dt
if no input && |v|<0.3:     vF -= sign(vF)*LOW_SPEED_FRICTION*dt

// 2. ドリフト状態
enter: handbrake && speed>5   or   (|β|>DRIFT_ENTER_SLIP && speed>DRIFT_ENTER_SPEED)
exit : |β|<DRIFT_EXIT_SLIP が 0.15s 継続 or speed<3
gripBlend: drift中→0、非drift→ GRIP_RECOVERY_TIME かけて 1 へ線形

// 3. ヨー
if handbrake:                                          // (v0.2) サイドターン：速度で回転速度が決まる
   ωTarget = -steer * HANDBRAKE_YAW_RATE * clamp(speed / HANDBRAKE_YAW_SPEED, 0, 1)
   k = HANDBRAKE_YAW_RESPONSE                          // 自己復元なし → 向きはプレイヤーが決める
else:
   δ = steer * δmax(vF)
   ωTarget = -(vF * tan(δ) / WHEELBASE)               // 右ステア(+)でθ減少
   ωTarget *= drifting ? DRIFT_STEER_GAIN : 1
   ωTarget += drifting ? -β * DRIFT_ALIGN * sign(vF) : 0
   k = lerp(YAW_RESPONSE_DRIFT, YAW_RESPONSE_GRIP, gripBlend)
ω += (ωTarget - ω) * (1 - exp(-k*dt))
非ドリフト時は |ω| ≤ speed*tan(STEER_MAX_LOW)/WHEELBASE（サイド中は ×HANDBRAKE_YAW_GAIN）にクランプ（停止中に車体が回り続けない）
θ += ω*dt

// 4. 横方向（θ更新後の f,r で再分解）
μ = handbrake ? LAT_HANDBRAKE : lerp(LAT_DRIFT, speed<2 ? LAT_GRIP_LOWSPEED : LAT_GRIP, gripBlend)
vL' = vL * exp(-μ*dt)
slide = (handbrake ? SLIDE_DECEL : 0) + ((handbrake || drifting) && !reverse ? SLIDE_BRAKE_DECEL*brake : 0)
vL' = approachZero(vL', slide*dt)                      // (v0.2) スライドの一定減速
if drifting && !handbrake: vF += sign(vF) * |vL - vL'| * DRIFT_MOMENTUM_TRANSFER   // ロックした後輪は押し出さない
drifting && |β| > (handbrake ? MAX_SLIP_HANDBRAKE : MAX_SLIP) なら速度を保ったまま vL' をクランプ
vel = f*vF + r*vL'
pos += vel*dt
```
**ポイント**: 車体の向き θ は ω で回り、速度ベクトルは横速度の減衰でゆっくり向きに追従する → 向きと進行方向のズレ（＝ドリフト角）が自然に発生。カウンターステアは ωTarget を逆向きにして角度を保持する操作になる。

**サイドターン → スライド停車（v0.2）**: Space を押したままステアを入れると、そのステア量に比例した速さで車体が回る（向きは進行方向に引き戻されない）。ステアを離すと約30°余分に回って止まり、そのまま真横に滑りながら `SLIDE_DECEL` で減速して静止する。フットブレーキで滑る距離を短くできる。回転速度は速度に比例して落ちるので、止まる直前ほど小さく角度を微調整できる。スリップ角の上限（MAX_SLIP）はドリフト中だけにかける。そのため、低速でサイドを離しても車が鼻先方向へ押し出されることはない。

### 2.4 衝突（v0.2 で最小実装、`physics/Collision.ts`）
- 障害物は `OBB(center, halfExtents, θ)` または円。車は OBB（4.2×1.8）。
- 2D SAT（`math2d.obbContact`）で最小貫通軸を求め、押し出す。法線方向速度は `-e * vN`（反発 e=`COLLISION_RESTITUTION`=0.2）にする。接線速度とヨーレートは `keep = 1 - (1 - COLLISION_FRICTION) * clamp(|vN| / CONTACT_SPEED)` 倍にする。軽く触れる程度ならほとんど減速しない（壁沿いに押し付けても止まらない）。
- `|vN| > CONTACT_SPEED (1.5 m/s)` の衝突は「接触」として数える（減点・ランク上限S）。シェイク trauma +0.3、衝突SE は Phase 3。
- 衝突対象は `stage.obstacles` のうち `pylon` 以外。物理ステップの直後に解決する（`PlayingState`）。
- パイロンは動的（ぶつかると速度方向に飛ぶ簡易演出、以後衝突無効）・接触カウント対象（Phase 2 後半）。

### 2.5 完全停止判定の閾値（まとめ）
| 名前 | 値 |
|---|---|
| `STOP_SPEED` | 0.05 m/s |
| `STOP_YAW` | 1.0 deg/s |
| `JUDGE_MIN_INSIDE` | 0.5 |

---

## 3. ミリ単位パーキング精度判定

### 3.1 定義
- 駐車枠 `Spot`: 中心 `S=(sx,sz)`、向き `θs`（車両が収まるべき前方向）、幅 `W`、長さ `L`、`allowReverse: boolean`（バック駐車も正解とするか）。
- 車両: 中心 `C`（物理の基準点＝フットプリント中心）、向き `θc`、`CAR_LENGTH × CAR_WIDTH`。
- 理想姿勢: 車両中心 = S、向き = θs（allowReverse 時は θs+π も可）。

### 3.2 位置ズレ（mm）
```
fs = (sinθs, cosθs), rs = (-cosθs, sinθs)
d = C - S
dLong = d·fs     // 前後ズレ（+ = 奥へ行き過ぎ）
dLat  = d·rs     // 左右ズレ（+ = 右）
posErr_mm = sqrt(dLong² + dLat²) * 1000
```

### 3.3 角度ズレ（deg）
```
Δ = wrapPi(θc - θs)                          // (-π, π]
if allowReverse: Δ = (|Δ| > π/2) ? wrapPi(Δ - π) : Δ
angleErr_deg = |Δ| * 180/π
```

### 3.4 4隅ズレ（表示用）
```
corners(C,θ) = C ± f*(CAR_LENGTH/2) ± r*(CAR_WIDTH/2)   // FL,FR,RL,RR の順
cornerErr_i = |corners(C,θc)[i] - corners(S,θs')[i]|      // θs' は採用した理想向き
maxCornerErr_mm = max_i(cornerErr_i) * 1000
```
リザルト画面で4隅それぞれのズレを mm 表示する（ランク判定には使わない。角度0.1°で隅が約4mmずれるため、位置と角度を独立評価する方が公平）。

### 3.5 枠内収まり率
```
carPoly  = corners(C,θc)（凸四角形）
spotPoly = 枠矩形 W×L（白線の内側線を境界とする）
insideRatio = area(clip(carPoly, spotPoly)) / (CAR_LENGTH*CAR_WIDTH)
```
- `clip` は Sutherland–Hodgman（凸×凸）、`area` は靴紐公式。
- `lineTouch = insideRatio < 0.9999`（白線踏み）。

### 3.6 ランク判定
位置ランクと角度ランクを個別に求め、**低い方**を採用。その後、収まり率で上限をかける。

| ランク | 位置ズレ | 角度ズレ | 表示 |
|---|---|---|---|
| **GOD** | ≤ 5 mm | ≤ 0.5° | `MILLI-PERFECT!!` |
| S | ≤ 20 mm | ≤ 1.5° | `PERFECT` |
| A | ≤ 50 mm | ≤ 3.0° | `GREAT` |
| B | ≤ 150 mm | ≤ 6.0° | `GOOD` |
| C | ≤ 300 mm | ≤ 10.0° | `OK` |
| MISS | それ以外 | | `MISS` |

収まり率による上限:
- `insideRatio < 0.9` → **MISS**
- `0.9 ≤ insideRatio < 1.0`（白線踏み）→ 上限 **B**
- 接触カウント ≥ 1 → 上限 **S**（GODは無接触のみ）
- （v0.2）**`driftFinish == false`（ドリフトせずに普通に停車）→ 上限 A**（`RANK_CONFIG.noDriftCap`）。精度がどれだけ高くても S / GOD にならず、ヒットストップ演出（4.2/4.3）も発生しない。

> 調整目標: 熟練者で GOD 率 3〜5%、S 率 20% 程度（いずれもドリフト・フィニッシュ時）。Phase 4 のプレイテストで閾値を再調整（`src/config/ranks.ts`）。

### 3.7 スコア計算
```
posScore   = round(6000 * exp(-posErr_mm / 80))        // 5mm→5636, 20mm→4673, 50mm→3212
angScore   = round(3000 * exp(-angleErr_deg / 3))      // 0.5°→2539, 3°→1104
timeScore  = round(3000 * clamp((timeLimit - t) / (timeLimit - parTime), 0, 1))  // t≤par で満点
driftBonus = driftFinish
  ? round(1000                                              // 成立ボーナス
        + 2000 * clamp((finish.maxDeg - 20) / (70 - 20))    // 停車直前ドリフトの最大角 20°→0 … 70°→2000
        + 2000 * clamp((finish.entrySpeed - 8) / (20 - 8))) // そのドリフト開始時の速度 8 m/s→0 … 20 m/s→2000
  : round(min(1000, driftTime_s * 250))                     // 不成立: 従来どおり（PLAYING中のドリフト累計時間）
driftMult  = driftFinish ? 1.25 : 1                    // (v0.2) ドリフト駐車倍率
insideFactor = insideRatio >= 1 ? 1 : insideRatio^4
penalty    = contacts * 500 + pylons * 300
godBonus   = rank == GOD ? 5000 : 0

total = max(0, round((posScore + angScore + timeScore + driftBonus) * insideFactor * driftMult) + godBonus - penalty)
MISS / FAIL の場合 total = 0
```
- 理論最大: (6000+3000+3000+5000)×1.25 + 5000 = **26250**（v0.1 は 18000）。
- ドリフトなしの最大は A ランクの 6000+3000+3000+1000 = **13000**（GOD ボーナス・倍率なし）。
- 係数はすべて `SCORE_CONFIG`（`finishBase / finishAngle* / finishSpeed* / finishMult`）。

### 3.8 リアルタイム精度ゲージ（PLAYING中）
- 枠中心までの距離 < 10m でゲージ表示。毎フレーム 3.2〜3.5 を計算（コストは数十flop）。
- ゲージ色: 予測ランク（現在姿勢で止まった場合）に応じ MISS灰 / C白 / B水色 / A緑 / S橙 / GOD金。
- 枠フレームの発光色も同じ色に同期。
- （v0.2）予測ランクは「今止まった場合」の `driftFinish`（= `DRIFT READY` 表示中か）を含めて計算する（READY でなければ A まで）。

### 3.9 ドリフト・フィニッシュ（v0.2 新設、`gameplay/DriftFinish.ts`）
停車確定（1.4）の直前 **2.0 秒以内**に、次の両方を満たす**ひと続きのドリフト**があれば `driftFinish = true`（ドリフト駐車成立）とする。
- 最大ドリフト角（|スリップ角 β| の最大）≥ **20°**
- ドリフトが途切れずに **0.25 秒**以上続いている

```
DriftFinishTracker.update(dt, drifting, |β|deg, speed)   // 毎物理ステップ（衝突解決の後）
  drifting が立ち上がった時刻 = 区間開始。その時の speed を entrySpeed として記録
  区間中に (経過 ≥ minDurationSec && 区間の最大角 ≥ minAngleDeg) を満たす間、
      qualLast = 現在時刻、qualMax = 区間の最大角、qualEntry = entrySpeed   // 最新の成立区間
ready  = (現在時刻 - qualLast) ≤ windowSec                                     // HUD「DRIFT READY!」
result = ready ? { ok: true, maxDeg: qualMax, entrySpeed: qualEntry } : { ok: false, 0, 0 }
```
- 設定は `DRIFT_FINISH_CONFIG = { windowSec: 2.0, minAngleDeg: 20, minDurationSec: 0.25 }`（`src/config/ranks.ts`、デバッグパネルで変更可）。
- 「ドリフト中」は物理の `drifting` フラグ（2.3）。速度が 3 m/s 未満になるとドリフトは解除されるが、スライド停車の最後の部分はふつう 2.0 秒の窓に収まる。
- 効果: ランク上限（3.6）、driftBonus と ×1.25（3.7）、HUD バッジ（7.1）、リザルト表示（7.2）。

---

## 4. ヒットストップ・スローモーション・Juice 演出

### 4.1 `TimeFx`（タイムスケール制御）
`timeScale` は以下の要求の最小値を採用。各要求は**実時間**で管理。
```
hitStop(durationReal)                       // timeScale=0
slowMo(scale, holdReal, easeOutReal)        // scale で hold、easeOutReal かけて 1.0 へ（easeInOutQuad）
approachSlow(scale)                         // 毎フレーム要求（任意機能）
```

### 4.2 GOD（≤5mm かつ ≤0.5° **かつドリフト・フィニッシュ**）タイムライン（実時間 t=0 が停車確定）
> v0.2: GOD / S のヒットストップ演出は **`driftFinish == true` のときだけ**発生する。ドリフトなしの停車はランク上限 A（3.6）なので、4.3 の A/B/C 演出になる。
| t (ms) | 出来事 |
|---|---|
| 0 | `hitStop(120)`。画面白フラッシュ（不透明度0.7→0、60ms）。**インパクトSE**（4.5参照）。シェイク trauma=0.6。枠フレームが金色に発光（emissive 3.0）、地面に金色リング衝撃波（半径0→6m、0.5s、実時間） |
| 0〜120 | 完全静止（煙・スキッド・車両すべて停止）。シェイクのみ実時間で揺れる |
| 120 | `slowMo(0.15, 1200, 400)` 開始。カメラを **ビューティーカメラ** へ 0.6s（easeInOutCubic）で遷移。ビネット（周辺減光 0→0.45）。BGM/エンジン音にローパス（cutoff 20kHz→800Hz） |
| 150 | 「MILLI-PERFECT!!」スタンプ: scale 2.0→1.0（easeOutBack, 250ms）、回転-8°→0°。紙吹雪パーティクル（120個、金/白/黄） |
| 300 | 位置ズレ数値カウントアップ「0.0 → 3.2 mm」（600ms）、角度表示 |
| 400 | 「ピタッ」高音ピングSE（1760Hz） |
| 1320 | timeScale 0.15→1.0（400ms） |
| 1720 | ローパス解除、`RESULT` へ（リザルトパネルが下からスライドイン 300ms） |

### 4.3 その他ランク
| ランク | 演出 |
|---|---|
| S | `hitStop(60)`、trauma 0.35、橙フラッシュ（0.4）、インパクトSE（弱め、ゲイン0.6）、`SHOWCASE` 0.8s で寄りカメラ |
| A/B/C | ヒットストップなし、停車チャイム、`SHOWCASE` 0.6s（ドリフトなしで上限 A に抑えられた停車もここ） |
| MISS | 低いブザー、カメラは寄らず 0.6s 後リザルト |
| FAIL | TIME UP: 画面彩度低下＋ブザー / COURSE OUT: 落下を俯瞰で見せる |

### 4.4 接近スロー（任意機能・フラグ `approachSlowMo`、初期 ON）
PLAYING 中、以下を満たす間 `approachSlow(0.6)`（0.2sで遷移）:
```
speed < 4 m/s かつ brake>0
予測停止点 P = C + velDir * (speed² / (2 * brakeDecel(vF)))
P の posErr < 40mm かつ 予測 insideRatio ≥ 0.95
```
「来るぞ…」という溜めを作る。操作性を損なう場合は OFF。

### 4.5 スキッドマーク
- 発生条件: `speed > 2` かつ（`|β| > 10°` or handbrake or `brake減速 > 15m/s²`）。
- 後輪2本の接地点から、前回発生点と結ぶ帯（幅0.22m）を追加。y=0.01、`polygonOffset`。
- `SkidMarks`: 単一 `BufferGeometry` のリングバッファ（最大 2000 セグメント）。強度で alpha 0.25〜0.6（頂点カラー）。リトライで count=0。
- 判定後も残す（リザルトで走行ラインが見える）。

### 4.6 白煙パーティクル
- `InstancedMesh`（低ポリ Icosahedron detail0、プール256）。ビルボード不要（ローポリ立体の煙で統一感）。
- 発生率 `rate = 40/s * clamp((|β|-8°)/25°, 0, 1) * clamp(speed/10, 0, 1)`、handbrake時は+20/s。
- 寿命 0.8〜1.4s、サイズ 0.4→1.6m（easeOut）、上昇 0.6 m/s、初速は車速×(-0.1)、色 #f4f4f4 → 不透明度 0.7→0。
- ゲーム時間で更新（スロー中は漂う）。

### 4.7 カメラシェイク
- Trauma 方式: `offset = maxOffset * trauma² * noise(t*freq)`、`maxOffset=0.25m`、回転 `1.5°`、`freq=25Hz`、trauma は 1.5/s で減衰（実時間）。
- 発生源: 衝突 +0.3、GOD 0.6、S 0.35、ドリフト中は微振動 `trauma = max(trauma, 0.08)`。

### 4.8 サウンド（Web Audio、すべてプロシージャル）
| SE | 生成方法 | トリガ |
|---|---|---|
| エンジン | sawtooth + square（+7cent デチューン）→ lowpass。`f = 55 + 220*(speed/MAX) + 30*throttle`。仮想ギア: speed 8/15/22 m/s で f を 0.65倍にジャンプ。cutoff = 400+2000*throttle。gain 0.08〜0.18 | 常時（PLAYING/READY） |
| スキール | ホワイトノイズバッファ（ループ）→ bandpass 1200Hz Q1.5。`gain = clamp((|β|-8°)/30°) * min(1, speed/10) * 0.35` | ドリフト中 |
| インパクト（GOD） | sine 55Hz→35Hz（0.4s 指数ピッチダウン）、attack 2ms / decay 0.6s、gain 0.9 ＋ ノイズクリック 20ms（highpass 2kHz） | 停車確定 t=0（実時間、timeScaleの影響を受けない） |
| ピタッ | sine 1760Hz + 2640Hz、decay 1.2s | GOD t=400ms |
| 停車チャイム | sine 880Hz 150ms | A/B/C |
| ファンファーレ | triangle で C5-E5-G5-C6（各90ms）→ 和音0.8s。GOD は +1オクターブの装飾と1.6s | RESULT 表示時 |
| カウントダウン | square 440Hz ×3（100ms）→ 880Hz（GO、250ms） | READY |
| 衝突 | ノイズ → lowpass 300Hz、80ms | 接触 |
| ブザー | square 110Hz 300ms | MISS/FAIL |
- マスター: `masterGain → DynamicsCompressor → destination`。スロー中は `masterLowpass` の cutoff を下げ、エンジン周波数に `timeScale^0.5` を掛ける。
- AudioContext は最初のキー入力で resume。

---

## 5. カメラ設計（`CameraRig`）

### 5.1 共通
- 補間は `k = 1 - exp(-rate * realDt)`（フレームレート非依存）。
- 各モードは「目標 position / lookAt / fov」を出力し、モード間はブレンド重み `w` でミックス。

### 5.2 チェイス（通常走行）
| パラメータ | 値 |
|---|---|
| 車両ローカルオフセット | (0, 3.2, -6.5) ※後方6.5m・高さ3.2m |
| 注視点 | 車両中心 + forward×4.0 + (0,0.8,0) |
| 位置追従 rate | 6 /s |
| カメラヨー | `camYaw → lerpAngle(θ, velDir, 0.35)` へ rate 8 /s で接近 |
| FOV | `62 + 12 * (speed/MAX_SPEED_FWD)` → 62°〜74° |

### 5.3 ドリフト時（チェイスの補正）
- カメラヨー追従 rate を 8 → **3.5 /s** に落とす（遠心力で遅れて回り込む感覚）。
- （v0.2）**スライド追従**: 車体の向きと進行方向のなす角を `travelAngle` とする。`slide = clamp(travelAngle / 60°)` に応じて、カメラヨーの進行方向ブレンドを 0.35 → **0.85**、注視方向を「車首方向」→「カメラヨー方向」へ寄せる（`CAMERA.chase.slideVelocityBlend / slideSlip`）。90° 振って横滑りしているあいだも、滑っていく先（駐車の隙間）が画面中央に見える。速度 2 m/s 未満とバック中は、ブレンドと進行方向を保持する（止まり際にカメラが振り戻らない）。
- 横オフセット: `lateral = -sin(β) * 0.8 m`（滑っている外側へずらし、ドリフト角を見せる）。
- FOV +4°、ロール `β * 0.05`（最大 3°）。
- グリップ復帰時は 0.35s かけて通常値へ。

### 5.4 接近カメラ（枠に近づいたとき）
- 条件: 枠中心までの距離 `dist < 12m` かつ `speed < 10 m/s`。
- 重み `w = smoothstep(12, 4, dist)`。
- 目標: 車両ローカル (0, 7.0, -7.0)、注視点は「車両中心と枠中心の中点」、FOV 55°。
- 狙い: ズレが真上寄りから視認でき、停止位置の微妙な差が分かる。

### 5.5 ビューティーカメラ（GOD / S 停車演出）
- 位置: 枠ローカル座標 `(-3.5, 4.5, -3.0)`（斜め後方上）を基準に、毎秒 6° で枠中心周りを周回。
- 注視点: 車両中心 + (0, 0.5, 0)、FOV 35°。
- 遷移: 0.6s easeInOutCubic（実時間）。

### 5.6 リザルトカメラ
- 枠中心の真上 12m からわずかに傾けた俯瞰（pitch 80°）、FOV 40°。枠と車体輪郭のズレを可視化する補助線（4隅のズレ線、赤）を表示。

### 5.7 READY / リトライ時
- チェイス目標位置へ**スナップ**（補間なし）。

---

## 6. ステージ設計（初期5ステージ）

### 6.1 データ形式（`src/stages/StageTypes.ts`）
```ts
interface StageDef {
  id: string; name: string;
  timeLimit: number; parTime: number;
  start: { x: number; z: number; heading: number; speed: number }; // ローリングスタート
  spot: { x: number; z: number; heading: number; width: number; length: number; allowReverse: boolean };
  floor: { kind: 'ground' | 'rooftop'; polygon?: [number, number][]; height?: number };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  roads: RoadDef[];          // 矩形道路・交差点・横断歩道
  obstacles: ObstacleDef[];  // 'wall' | 'building' | 'parkedCar' | 'pylon' | 'planter' | 'guardrail'
  guides?: GuideDef[];       // (v0.2) 路面の目安ペイント（6.4）
  decor: { seed: number; trees: number; buildings: 'auto' | BuildingDef[] };
}
// (v0.2) heading = 矢印の向き（dashLine は heading に直交して引く）。width = heading に直交方向、length = heading 方向
interface GuideDef { kind: 'chevrons' | 'dashLine'; x: number; z: number; heading: number;
  width: number; length: number; count?: number }
```
※座標は start 位置を原点付近に置き、進行方向 +Z。heading の単位は rad。

### 6.2 ステージ一覧

| # | 名前 | 枠 | 時間制限 / パー | 初速 | 学習要素 |
|---|---|---|---|---|---|
| 1 | **T字路・横滑り縦列**（v0.2） | T字路の向こう側、前後に車が詰まった縦列の隙間 3.0×6.5（±90°、バック可） | 15s / 6s | 18 m/s | 高速進入 → Space＋ステアで90°振る → 横滑りでピタッと止める（ドリフト駐車の基本） |
| 2 | 交差点ドリフト縦列 | 右折直後の縦列 2.3×6.0 | 16s / 9s | 14 m/s | ドリフトで曲がり→縦列枠へ流し込み |
| 3 | 直角スライド・ショップ前 | 道路脇の直角駐車 2.5×5.0（バック可） | 14s / 7s | 14 m/s | サイドブレーキで90°向き変え |
| 4 | S字クランク狭小枠 | コーナー立ち上がり直後 2.1×4.6 | 18s / 11s | 12 m/s | 切り返しドリフト、狭い枠 |
| 5 | 屋上パーキング | 屋上端・柵なし側を向く 2.4×5.0 | 20s / 12s | 13 m/s | 180°ターン、オーバーラン＝落下 |

### 6.3 各ステージ詳細

**Stage 1: T字路・横滑り縦列**（v0.2 で「ストレート一発停め」から差し替え。旧版はまっすぐ進んでブレーキで止めるだけで、ドリフトが不要だった）
- 進入路A: 幅10m、x=-5〜5、z=-10〜47。交差点部（intersection）z=47〜50。突き当たりは横道B（heading π/2、z=50〜60、x=-45〜45）とのT字路。横断歩道 z=14。
- 枠: 中心 (0, 58.2)、heading +π/2、**幅3.0（Z方向）×長さ6.5（X方向）**、`allowReverse=true`（左右どちらへ振っても可）。進入路の正面、横道Bの奥側の路肩（縁石 z=60）に沿った縦列駐車の隙間。
- 縦列の駐車車両（向き ±π/2）: x=±5.55（バンパー |x|=3.45 ＝枠線のすぐ外）、x=±13.3。ダミー枠 x=±6.65、±13.3（開いた側が目標枠を向く）。
- スタート: (1.4, 0)、heading 0、**18 m/s**（左車線を高速進入）。
- **想定ルート**: アクセルを離して流す → 黄色の破線 z=45 で **Space＋→** → 約 0.55s で約90°振る → Space を押したまま約13m 横滑り → 隙間で静止。速すぎたらフットブレーキでスライドを縮める。
- **グリップでは決まらない**: 最小回転半径（約4.2〜4.5m）のため、低速のフルロックでは前後の車に当たるか、枠中心から約1m以上ずれる（MISS）。そもそもドリフトなしは上限 A。`tests/stage01.test.ts` で「ガイド通りの入力でドリフト駐車が成立する」「グリップで入るどの走り方でも、接触なしで C 以上にはならない」を確認している。
- 路面ペイント（6.4）: 左車線 x=1.4 に前向きシェブロン×4（z=29〜43）→ 横断する黄色破線 z=45（ここで Space＋→）→ 右（-X）向きシェブロン×3（z≈46.4）。破線の位置は、スタート速度のまま流してきた場合に合わせてある。

**Stage 2: 交差点ドリフト縦列**
- 道路A: x=-5〜5、z=-10〜65。交差点中心 (0, 60)、10×10。道路B: z=55〜65、x=-80〜5（右折で -X 方向へ）。
- 枠: 中心 (-35, 56.15)、heading -π/2、幅2.3×長さ6.0（道路Bの右側＝-Z側の路肩）。
- 前後の駐車車両: (-27.5, 56.15)、(-42.5, 56.15)。交差点角に建物（ショートカット防止の壁）。
- 交差点に横断歩道4本。

**Stage 3: 直角スライド・ショップ前**
- 道路: x=-6〜6、z=-10〜80。左側（+X）に直角駐車枠列 x=6〜11、z=40/42.5/45/47.5/50（各幅2.5）。
- 目標枠: 中心 (8.5, 45)、heading +π/2（頭から）、allowReverse=true。
- z=42.5 と 47.5 に駐車車両。x=11.5 にショップの壁。対向側に歩道と木。

**Stage 4: S字クランク狭小枠**
- 中心線: (0,0)→(0,28)→左カーブ→(10,45)→右カーブ→(12,58)→直進。
- パイロンゲート（幅5m）: G1 (0,30)、G2 (8,45)、G3 (12,58)。パイロンは接触で減点。
- 枠: 中心 (12, 70)、heading 0、**2.1×4.6**（左右余裕 15cm／前後 20cm）。両脇にプランター（壁 OBB）が枠線外 0.3m。

**Stage 5: 屋上パーキング**
- フロア: 高さ 20m、多角形 x=-20〜20、z=-10〜50。地上には縮小した街並み（遠景、衝突なし）。
- ガードレール: x=±20 の z=-10〜40、z=-10 側。**z=40〜50 の両端と z=50 辺は柵なし**（180°ターン失敗＝落下）。
- 柱（OBB 0.8×0.8）を 10m 間隔で配置。
- 枠: 中心 (-17.4, 12)、heading -π/2（屋上の柵なし端 x=-20 方向を向く頭入れ）。その区間（z=8〜16）のみ柵なし→行き過ぎると落下。
- 想定ルート: 直進→奥で 180° ドリフトターン→戻りながら左へ流し込み。

### 6.4 共通の見た目要素
- アスファルト `#4a4e5a`、白線 `#f5f5f0`（幅0.15m）、横断歩道（0.5m 幅ストライプ×8、Instanced）、歩道タイル `#d9cfc0`/`#cfc4b3` の市松（1m グリッド、Instanced or 頂点カラー）。
- （v0.2）**ドリフト目安ペイント**（`render/builders/GuidePaint.ts`、黄 `#ffc21a`、1メッシュに結合）: `chevrons` は「^」形の矢印を `count` 個（腕の太さ 0.32m）、`dashLine` は heading に直交する破線（0.9m 描いて 0.55m 空ける）。初めてでも「ここでサイドを引いて、こっちへ振る」と分かるようにする。交差点部（intersection）の矩形内には白線を引かない（T字路の口を横切る線を出さない）。
- 木: 幹 Cylinder(6面) `#8b5a3c` + 葉 Icosahedron(detail0) or Cone(6面) `#5cbf6a`/`#3fa35a`。ランダム回転・スケール 0.8〜1.3（seed 固定）。
- 建物: Box + 窓帯（頂点カラーの帯 or 小さな Box の Instanced）。パステル `#f2a65a #7fc8f8 #ffd166 #ef8a8a #a0d995`。屋上に室外機 Box。
- 空: 背景グラデーション（`scene.background` に縦グラデの CanvasTexture `#8ecdf7`→`#e8f6ff`）、Fog（near 60, far 180）。
- ライト: HemisphereLight（空 `#ffffff` / 地 `#b0a48c`, 0.9）+ DirectionalLight（0.9、影 2048、カメラ追従の影範囲 40×40m）。
- マテリアル: `MeshLambertMaterial({ flatShading: true })` を基本（軽量）。発光要素のみ `MeshBasicMaterial`。
- **目標マーカー**: 黄 `#ffd400` の Octahedron（半径0.8、Y方向に1.4倍）＋下向き Cone 矢印。枠上空 y=4.0、90°/s 回転、±0.3m を 1Hz で上下。車両が 6m 以内で不透明度→0.2（視界を遮らない）。
- **枠フレーム**: 4本の細い Box（幅0.15、高さ0.02）を `MeshBasicMaterial` で発光、1.2Hz で明滅（輝度 0.7〜1.0）、色はリアルタイム予測ランク色。
- 描画コスト目標: ドローコール ≤ 200、三角形 ≤ 150k。

---

## 7. UI / HUD 設計

### 7.1 HUD（PLAYING）
```
┌───────────────────────────────────────────────┐
│ STAGE 2  交差点ドリフト縦列        ⏱ 07.42 / 16.00 │  ← 上部中央: 経過時間（残り3sで赤点滅）
│                                     BEST 8.91 │
│              ⟪ DRIFT READY! ⟫                 │  ← (v0.2) ドリフト・フィニッシュ条件成立中だけ表示
│                                               │
│                 [ 精度ゲージ ]                 │  ← 枠まで10m以内で中央下に出現
│         ±  23.4 mm   ∠ 1.82°   IN 100%        │
│         ■■■■■■■□□□  予測: A                    │
│                                               │
│ (ドリフト角メーター)                  [ 87 km/h ] │
│   ◜ 34° ◝  DRIFT x1.8s                         │
└───────────────────────────────────────────────┘
```
- タイマー: `ss.cc` 形式、等幅フォント。
- スピード: km/h 整数（`speed*3.6`）。
- ドリフト角: 半円メーター（0〜70°）、ドリフト中は数値が橙で拡大、累計ドリフト時間表示。
- 精度ゲージ: 位置ズレ（<1000mm は `xx.x mm`、以上は `x.xx m`）、角度ズレ（0.01°）、収まり率、予測ランク色バー。右側に**ミニ俯瞰図**（枠矩形と車体輪郭を 1:50 で描画した 120×120px の SVG、ズレを誇張表示×5 のトグルあり）。
- 停止したが insideRatio<0.5 のとき「枠に半分以上入れて停車！」ヒント。
- （v0.2）**`DRIFT READY!` バッジ**: `DriftFinishTracker.ready`（3.9）の間だけ、タイマーの下中央に表示する。登場時に 1.6→1.0 倍でポップ。背景は青→シアン→金→橙のグラデーションが流れ、外側の発光が青↔金で脈動する（CSS アニメーション）。「このまま枠へ滑り込めば S/GOD が狙える」とひと目で分かるようにするのが目的。条件が切れたら消える。

### 7.2 リザルト画面
```
        ★ MILLI-PERFECT!! ★          （ランクスタンプ）
   [ DRIFT FINISH ×1.25  最大 72° / 進入 65 km/h ]   ← (v0.2) 青→金の帯
   位置ズレ      3.2 mm   （前後 +2.1 / 左右 -2.4 mm）
   角度ズレ      0.12°
   4隅ズレ      FL 4.1  FR 3.0  RL 5.2  RR 2.8 mm
   収まり率      100.0 %
   タイム        5.84 s  (PAR 6.00)
   ─────────────────────
   精度   5,636 + 2,880
   タイム 3,000   ドリフト 4,667   ドリフト駐車 ×1.25   GOD +5,000   接触 -0
   SCORE  25,229      NEW RECORD!
   BEST   ズレ 3.2mm / タイム 5.84s / スコア 25,229

   [R] リトライ   [Enter] 次のステージ   [Esc] タイトル
```
- （v0.2）ドリフトせずに停車した場合は、帯の代わりに **`NO DRIFT（ドリフト駐車でS/GOD解放！）`**（橙の枠付き）を表示する。このときランクは A が上限（3.6）。
- 数値は 300ms ずつ順番にカウントアップ表示（Enter で即全表示）。
- 自己ベスト更新項目は金色＋「NEW」。
- 背景は 5.6 のリザルトカメラ映像（4隅のズレ線付き）。

### 7.3 タイトル / ステージ選択（Phase 4）
- タイトル: ロゴ（DOM＋CSSアニメ）「PRESS ANY KEY」。背景でゴースト（またはデモ）走行。
- ステージ選択: カード5枚（名前、PAR、自己ベストランク・ズレ・スコア）。前ステージ C 以上でアンロック。

### 7.4 保存（`SaveStore`）
- キー: `ldmp.v1.save`
```json
{ "version": 1,
  "stages": { "s01": { "bestScore": 0, "bestTime": null, "bestPosErr": null, "bestRank": null, "plays": 0 } },
  "unlocked": ["s01"],
  "settings": { "volume": 0.8, "approachSlowMo": true, "commitMode": "auto", "showGhost": true } }
```
- ゴースト: キー `ldmp.v1.ghost.<stageId>`。ベストスコア更新時のみ保存。
  - 30Hz（ゲーム時間）で `x, z, θ` を Float32Array に記録（最大 20s × 30 = 600 サンプル ≈ 7.2KB）→ base64。
  - 再生: 経過時間で隣接サンプルを線形補間（θは最短角補間）。半透明（opacity 0.35）の水色車体、衝突なし。
- localStorage 例外（容量・プライベートモード）は握りつぶしてメモリ保持にフォールバック。

---

## 8. ディレクトリ構成とモジュール設計

```
/
├─ index.html                 # #app(canvas) と #ui(DOM オーバーレイ)
├─ package.json / tsconfig.json / vite.config.ts / vitest.config.ts
├─ docs/  SPEC.md  TASKS.md
├─ src/
│  ├─ main.ts                 # エントリ。Game 生成
│  ├─ core/
│  │  ├─ Game.ts              # rAF ループ・固定ステップ・状態ディスパッチ
│  │  ├─ TimeFx.ts            # timeScale（hitStop/slowMo/approachSlow）
│  │  ├─ StateMachine.ts      # 汎用 FSM（enter/exit/update/fixedUpdate）
│  │  ├─ Input.ts             # キー/パッド → アナログ化された InputState
│  │  └─ EventBus.ts          # 型付きイベント（stop, judge, collide, driftStart...）
│  ├─ config/
│  │  ├─ tuning.ts            # 車両物理パラメータ
│  │  ├─ ranks.ts             # ランク閾値・スコア係数
│  │  ├─ camera.ts            # カメラパラメータ
│  │  └─ palette.ts           # 色定義
│  ├─ physics/                # ★Three非依存
│  │  ├─ math2d.ts            # Vec2, wrapPi, lerpAngle, OBB, ポリゴン面積/クリップ
│  │  ├─ CarPhysics.ts        # step(state, input, dt, params): CarState
│  │  └─ Collision.ts         # SAT・押し出し・応答
│  ├─ gameplay/               # ★Three非依存
│  │  ├─ ParkingJudge.ts      # posErr/angleErr/corners/insideRatio
│  │  ├─ DriftFinish.ts       # (v0.2) ドリフト・フィニッシュ判定（3.9）
│  │  ├─ Scoring.ts           # rank / score
│  │  ├─ StopDetector.ts      # 停車確定判定
│  │  ├─ RunSession.ts        # 1プレイの状態（タイマー、統計、接触数）
│  │  └─ Ghost.ts             # GhostRecorder / GhostPlayer / encode/decode
│  ├─ states/                 # 各ゲーム状態（StateMachine に登録）
│  │  ├─ TitleState.ts  ReadyState.ts  PlayingState.ts  JudgeState.ts
│  │  ├─ HitStopState.ts  ShowcaseState.ts  FailState.ts  ResultState.ts
│  ├─ stages/
│  │  ├─ StageTypes.ts
│  │  ├─ stage01.ts … stage05.ts
│  │  └─ index.ts             # STAGES 配列
│  ├─ render/
│  │  ├─ Renderer.ts          # WebGLRenderer, scene, lights, resize
│  │  ├─ CarView.ts           # ローポリ車体・ホイール（舵角/回転）・補間
│  │  ├─ GhostView.ts
│  │  ├─ StageBuilder.ts      # StageDef → THREE.Group（キャッシュ）
│  │  ├─ builders/  Road.ts  Sidewalk.ts  Crosswalk.ts  Buildings.ts  Trees.ts
│  │  │             ParkingSpot.ts  Marker.ts  Rooftop.ts  Obstacles.ts  GuidePaint.ts(v0.2)
│  │  ├─ SkidMarks.ts         # リングバッファ帯
│  │  ├─ Particles.ts         # 煙・紙吹雪・衝撃波リング（Instanced プール）
│  │  └─ Materials.ts         # 共有マテリアル（使い回し）
│  ├─ camera/
│  │  ├─ CameraRig.ts         # モード・ブレンド
│  │  └─ Shake.ts
│  ├─ audio/
│  │  ├─ AudioEngine.ts       # context, master, lowpass, compressor
│  │  ├─ EngineSound.ts  SkidSound.ts
│  │  └─ Sfx.ts               # impact, ping, chime, fanfare, countdown, crash, buzzer
│  ├─ ui/
│  │  ├─ Hud.ts  PrecisionGauge.ts  ResultScreen.ts  TitleScreen.ts  StageSelect.ts
│  │  ├─ Overlay.ts           # フラッシュ・ビネット・スタンプ
│  │  └─ styles.css
│  ├─ save/SaveStore.ts
│  └─ debug/DebugPanel.ts     # ?debug=1 で lil-gui、?stage=N で直接起動
└─ tests/
   ├─ math2d.test.ts  carPhysics.test.ts  collision.test.ts
   ├─ parkingJudge.test.ts  scoring.test.ts  stopDetector.test.ts  ghost.test.ts
   ├─ driftFinish.test.ts  stage01.test.ts（v0.2: ガイド通りの入力でドリフト駐車が成立するかを end-to-end で確認）
```

### 8.1 主要インターフェース
```ts
// physics/CarPhysics.ts
interface CarState { x: number; z: number; heading: number; vx: number; vz: number;
  yawRate: number; steer: number; drifting: boolean; gripBlend: number; slip: number; }
interface DriveInput { throttle: number; brake: number; steer: number; handbrake: boolean; }
function stepCar(s: CarState, inp: DriveInput, dt: number, p: Tuning): void; // in-place（GC回避）

// gameplay/ParkingJudge.ts
interface JudgeResult { posErrMm: number; dLongMm: number; dLatMm: number;
  angleErrDeg: number; cornerErrMm: [number, number, number, number];
  insideRatio: number; lineTouch: boolean; }
function judge(car: CarPose, spot: SpotDef, dims: CarDims): JudgeResult;

// gameplay/Scoring.ts
type Rank = 'GOD' | 'S' | 'A' | 'B' | 'C' | 'MISS';
function rankOf(j: JudgeResult, contacts: number, driftFinish: boolean, cfg: RankConfig): Rank; // v0.2
function scoreOf(j: JudgeResult, rank: Rank, run: RunStats, stage: StageDef, cfg: ScoreConfig): ScoreBreakdown;
// RunStats.finish: DriftFinishResult { ok, maxDeg, entrySpeed }、ScoreBreakdown に driftFinish / driftMult（v0.2）

// gameplay/DriftFinish.ts（v0.2）
class DriftFinishTracker { update(dt, drifting, slipDeg, speed): void; readonly ready: boolean; result(): DriftFinishResult }

// physics/Collision.ts（v0.2）
function collideCar(s: CarState, boxes: readonly Obb[], p: Tuning): number; // 最大衝突速度 m/s
```

### 8.2 依存の向き
`states → (gameplay, physics, render, camera, audio, ui)`、`render/ui/audio` は `EventBus` を購読するのみ。`physics`・`gameplay` は他モジュールに依存しない。

### 8.3 非機能要件
- 60fps（ミドル帯ノートPCの内蔵GPU、1920×1080、`devicePixelRatio` 上限 2）。
- 初回ロード < 2s、バンドル < 400KB gzip。
- GC 抑制: 毎フレームの Vector3 生成禁止（モジュールスコープの一時変数を再利用）。
- `?stage=N` で該当ステージを直接 READY 起動、`?debug=1` でパラメータパネル・判定ポリゴン可視化・FPS表示。
