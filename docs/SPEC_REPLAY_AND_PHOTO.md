# SPEC: リプレイ（自分の走り／ベストラン観戦）＋ フォトモード（v1.8）

> 状態: **実装済み（v1.8）**。7 章の決定事項は **Q1〜Q5 すべて A で確定**。フォトモードのキーは実装時に **F → X** へ変更（F は既存の全画面切替 FullscreenUi と衝突するため。下記の F 表記はすべて X と読み替え）。
> 関連: docs/SPEC.md 1.2（状態遷移）、5.5（ゴースト）、5.6（保存）、6（カメラ）、9.4（リザルト）、9.5（コース選択）、15.5–15.11（ランキング・1 位ゴースト）、16（ルーム対戦）、SPEC_COCKPIT_AND_INTRO_CAM 2–4（視点・カメラ監督・イントロ経路）、SPEC_TOUGE_COURSE 3.6（地形クリアランス）、SPEC_WEATHER_AND_REAR_VIEW 3（天候）。

---

## 0. 要約

| 項目 | 方針 |
|---|---|
| 再生方式（自分の走り） | **入力テープ＋決定的再シミュレーション**。`RaceSim` は同じ入力列で完全に同じ状態になる（`tests/determinism.test.ts`）ので、各ステップの「操作の意図」1 byte（アクセル／ブレーキ／左／右／ドリフト）と交通シード等を記録し、再生時に本物の `RaceSim` を回す。**ステア角・ドリフト火花・スキッド・ブレーキランプ・ブースト炎・一般車・暴走族・接触・ダメージ煙・クラッシュ／コースアウト演出・音・HUD がすべて追加実装なしで再現**される。 |
| 再生方式（位置だけ） | オンライン 1 位（`HDAZ` 15 Hz）と本機能より前の PB（`HDAG` 30 Hz）は位置の記録しかない → **位置再生モード**。速度・ヨーレート・スリップ角・ステア角を位置列から推定して車体とエフェクトを動かす。一般車は出さない（シード不明）。 |
| Firebase | **変更なし**（ルール・パス・`data` ≤ 32000 文字・`HDAZ` フォーマットすべて据え置き）。フラグ byte の未使用 2 bit（bit6/7）だけを「壁擦り」「ダメージ煙」に使う案（旧クライアントは無視するので互換）。 |
| 新ステート | `replay`。RESULT / WRECKED / COURSE_SELECT の上に `fsm.suspend('replay')` で重ねる → 終了時は `resume()` で元の画面に戻り、**RESULT の `enter`（ランキング送信）が再実行されない**。 |
| シーク | ドラッグ中は位置記録（今の走りは毎回録っている `GhostRecorder`、PB は保存済みゴースト）で即時プレビュー、指を離したら再シミュレーションで追い付く（フレーム予算つき分割実行）。計測: 60 秒の走りの再シミュレーションは PC で 0.06〜0.19 秒。 |
| 再生コントロール | 再生／一時停止、シークバー（CP 目盛り）、`0.25x / 0.5x / 1x / 2x`、カメラ切替、HUD 切替（REPLAY 最小 / ゲーム HUD / なし）、📷 フォトモード。PC キー＋スマホ横は画面下 40〜44 px の操作バー（3 秒で自動非表示）。 |
| リプレイカメラ | AUTO（中継ディレクター）／CHASE／COCKPIT／TV（トラックサイド定点）／CINEMA（低角度サイド追従）／HELI（俯瞰）。共通の純 TS ガード（壁・ビル回廊・上層デッキ天井・地形・樹木・ガントリー／街灯・視線）でめり込みを防ぐ。定点はコースごとに事前計画して全 4 コースをテストで検証。 |
| フォトモード | リプレイ中＋ソロの一時停止中に 📷 / `X`（当初案 `F`）。自車中心のオービット（ドラッグ回転・ホイール／ピンチで距離・高さ・FOV）、貫通制限つき。UI 非表示、PNG 保存／共有シート、透かし（ロゴ＋コース＋タイム）、天候の一時切替（晴れ／雨／霧、退出時に元へ戻す・保存しない）。 |
| スクリーンショット | 既存 `Renderer.snapshot()` と同じ「描画直後に同じタスク内で 2D キャンバスへコピー」方式 → **`preserveDrawingBuffer` 不要**。オーバーレイ（スピードライン・ミラー・クロスフェード）は撮影時だけ外す。 |
| 追加ストレージ | PB 更新時に入力テープ（推定 3〜7 KB/分、base64）を localStorage に追加保存。「今の走り」はメモリのみ（直近 1 本）。 |

---

## 1. 既存コードの調査結果

### 1.1 ゴーストの記録・保存（`src/gameplay/Ghost.ts`、`src/config/ghost.ts`、`src/save/SaveStore.ts`）

- **記録は毎ラン行われている**: `PlayingState.enter → Game.beginGhostRecording()`、`Game.stepRace(inp, timed)` が timed のときだけ `ghostRec.step(captureGhost())`。`SAMPLE_EVERY = 4`（120 Hz ÷ 4 = **30 Hz**）。保存（`encode`）するのは **PB 更新時だけ**（`Game.finishRun` → `save.setGhost`）。つまり「今の走り」の位置列はゴール直後もメモリに残っている（`ghostRec.toPlayer(meta)` で取り出せる）。DNF・クラッシュ時も recorder の中身は次の `clear()` まで残る。
- サンプル内容: `x, y(描画高さ: 路面＋ジャンプ), z, heading, sU`（各 f32）＋ `flags` u8。
  - flags: bit0 DRIFT、bit1 BRAKE、bit2–3 MT レベル 0..3、bit4 BOOST、bit5 AIR、**bit6–7 未使用**。
- バイナリ `HDAG`: `magic | u16 format(=1) | u16 courseVersion | u16 sampleRate | u16 idLength | u32 count | courseId | f32×5 列 | u8 flags 列` → base64 → localStorage `hda.v1.ghost.<mode>.<courseId>`。21 B/サンプル → **60 秒 ≈ 37.8 KB（base64 ≈ 50 KB）**。
- `GhostPlayer.sampleAt(t)` は**線形補間**（θ は最短弧）、flags は近い方のサンプル。`timeAt(sU)` は進捗→時刻。
- **記録されていないもの**: ステア角、スリップ角、速度ベクトル、ヨーレート、HP、壁擦り、接触、スキン、交通シード、暴走族の有無、入力。`GhostView` は半透明モデル＋ブレーキランプ＋後輪のドリフト光だけを描く（火花・スモーク・スキッドは出ない）。
- `SaveStore`: courseVersion が変わるとその course × mode の PB・ゴーストを破棄（5.6）。localStorage 失敗時はメモリ保持へフォールバック。

### 1.2 オンライン 1 位ゴースト（`src/online/ranking/topGhost.ts`、`database.rules.json`）

- パス `/v1/ghosts/<board>/<mode>` = `{ uid, name, timeMs, at, data }`。`data` は `HDAZ`: **15 Hz に再サンプリング**、先頭 f32×5 ＋ 以降 i16 差分（位置 0.01 m、角度 1e-4 rad 量子化）＋ flags u8。60 秒 ≈ 10 KB（base64 ≈ 13 000 文字）。
- ルール: `data` は文字列 16〜**32000** 文字（≈ 190 秒）、子は `uid/name/timeMs/at/data` のみ（`$other: false`）→ **フィールド追加（スキン・シード等）はルール変更なしでは不可**。書き込みは自分の lb 記録と同タイムかつ既存より速い場合のみ。
- `decodeTopGhost` は `FORMAT !== 1` を拒否する → **フォーマットを上げると旧クライアントは 1 位ゴーストを読めなくなる**。上げない。
- flags はそのまま（`sampleAt` の近い方）運ばれるので、**bit6/7 を新たに使っても旧クライアントは無視する**（`GhostView` は個別マスクでしか見ない）＝唯一の無改変拡張余地。
- `TopGhostService.fetch(board, mode, meta, includeOwn)` はメモリキャッシュ付き。観戦用は `includeOwn = true` で呼べば自分が 1 位でも取れる。名前は lb 側の現在名を優先済み。
- 交通シードは記録されないので、1 位の走りの一般車は再現できない。

### 1.3 シミュレーションの決定性（`src/gameplay/RaceSim.ts`）

- `RaceSim.step(input, FIXED_DT, timed)` は純 TS・固定 120 Hz。一般車は `generateTraffic(seed)` のスケジュール＋接触時の「バンプ」積分で、プレイヤーとの接触も含めて決定的。暴走族は `planBosozoku(seed, mode, pattern)`。`Math.random` は `randomTrafficSeed()` のみ。
- 1 ランを再現するのに必要なもの: コース（id・version）、`mode`、`trafficSeed`、暴走族モード／パターン、デバッグフラグ（`trafficFrozen / contactsOff / noDamage / noCourseOut`）、GO 時点の入力アナログ値と `car.steer`、各ステップの `DriveInput`。
- **入力はすべてデジタル**（キー／タッチパッドの左右・ドリフト・ブレーキ・AUTO アクセル。ゲームパッドなし）。`Input.sample(dt)` がデジタル状態から throttle / brake / steer をランプで作る（左右同時押しは後押し優先の `lastSide`）。→ ランプを純関数に切り出せば「1 ステップ 1 byte の意図」から**同じ倍精度の値を完全再現**できる（float 量子化による誤差がない）。
- `?bot=1` の `autoDrive()`、FINISH 後の `finishCruise()`、WRECKED 中の `IDLE` も状態の決定的関数 → テープには「誰が運転したか」だけ記録すればよい。
- `RaceSim` に snapshot / restore は**無い**（任意時刻へのシークは 0 からの再シミュレーションになる）。
- **計測（PC、Vitest 上、オートパイロット込み、7200 ステップ = 60 秒）**:

| コース | 1 ステップ | 60 秒分 |
|---|---|---|
| BAYSIDE HIGHWAY（交通 26） | 17.4 µs | 125 ms |
| MIDTOWN LOOP（交通 25） | 17.5 µs | 126 ms |
| SKYLINE JUNCTION（交通 69） | 26.4 µs | 190 ms |
| MOONRIDGE PASS（交通 5） | 8.3 µs | 60 ms |

  スマホはこの 3〜5 倍と見込む（最悪 ≈ 1 秒）→ シークは分割実行＋位置記録プレビューで体感を隠す（2.4）。

### 1.4 ステート遷移（`src/core/StateMachine.ts`、`src/states/*`）

- `change(name)` と、1 段だけの `suspend(name) / resume()`（下のステートは exit も再 enter もされない）。現在 `PAUSED` が READY / PLAYING の上に suspend で載る。
- `ResultState.enter` は `resultScreen.show` と `online.resultShown()`（→ `ranking.onRunFinished`：送信・順位取得・1 位ゴーストの offer）を呼ぶ。**リプレイから RESULT へ `change` で戻すと送信処理が再実行される** → リプレイは `suspend` で重ねるのが正解。
- RESULT / FINISH は `finishCruise()` で自車を走らせ続け、WRECKED は `IDLE` で滑走を続ける。suspend 中は `fixedUpdate` が呼ばれないのでそのまま凍結される。
- `Game.frame()` は R（リトライ）・G（ゴースト）を title / courseSelect / onlineMenu / lobby / mpResult 以外で全体処理している → `replay` も除外リストに入れる必要あり。
- `Game.sim` は `loadCourse` で差し替わる可変参照（`sim!: RaceSim`）。描画・HUD・音・カメラはすべて `this.sim` を読む → **リプレイ中だけ別インスタンスの `RaceSim` を差し込み、終了時に元へ戻す**ことで、元の RESULT／デモ走行の状態を一切壊さずに済む。`courseTrack()` はキャッシュ済みなので追加の `RaceSim` 生成は軽い。
- 視覚専用の処理（`Game.wreckRun` の落下・破片、`applyFall`、`emitStepEvents` → FX／音／ポップアップ）は Game 側にある。`wreckRun` は保存処理と演出が混在しているので、演出部分を切り出す必要がある。

### 1.5 カメラ（`CameraDirector.ts`、`CameraRig.ts`、`CockpitCam.ts`、`cameraClearance.ts`、`introPath.ts`）

- `CameraDirector.update(frame)` が毎フレーム、チェイスリグを常時更新し、表示中の視点（chase / cockpit）とイントロの合成を行う。視点切替は `hooks.capture()`（前フレームの絵を固定してフェード）＋ `hooks.setMeshMode(view)`（コックピット時は外装の見えない部品を隠し内装を出す）。**外部からカメラを上書きする口は無い** → `override` を追加する。
- `cameraClearance.clearCamera(cam, car, surface, ground, minClear)`（純 TS）: カメラ直下と周囲 4 点（RING 1.5 m）の路面／地形＋車への視線（LOS 8 サンプル程度）が地面より上になるまで持ち上げ、持ち上げ過ぎ（MAX_LIFT 4 m）なら車側へ引き寄せる。**対象は「下にある面」だけ**。壁・ビル・上層デッキ（天井）・ガントリー・街灯・樹木は見ていない。
- `introPath.ts`（純 TS）: 事前に 25 サンプルを `wallLeft/wallRight − WALL_MARGIN`、近くの車（`OBSTACLE_CLEAR`）、路面／地形（＋視線）でチェックし、半径の縮小・高さの持ち上げを平滑化して再生、ダメなら背後ドリーに縮退。**「事前計画＋検証＋縮退」の型はリプレイの定点カメラにそのまま流用できる**。`trackSurfaceAt()` は路面高さ（デッキ外は地形）を返す。
- 立体交差: `physics/track/Stacking.ts` の `decksCovering(track, x, z, s, out, margin)` が「その平面位置を覆う別区間のデッキと路面高さ」を返す（`StackedLayout.otherDeck` で街灯が上層を突き抜けない判定に使用済み）→ **SKYLINE JUNCTION の 360° JCT ループ下で天井判定に使える**。デッキ厚 `DECK.THICKNESS = 1.4 m`。
- 都市の障害物: ガントリー（`GANTRY_HEIGHT 7 m`、START / CP / GOAL の s 位置＝コースデータから既知）、街灯（`LAMP_HEIGHT 6.5 m`、36 m 間隔で左右交互、`lampPlacements(track)` あり）、橋脚（デッキ下、32 m 間隔）、ビルは**中心線から 16 m 以上離れる**（`HIGHWAY_CITY.CORRIDOR_HALF`）。カーブ矢印板は欄干上 1.65 m。
- 峠（MOONRIDGE）: 地形 `CourseView.groundAt(x, z)`、樹木は**壁線から 4 m 以上外**（`TOUGE_PROPS.CORRIDOR`）、最大 120 m まで 3500 本、ヘアピン標識。夜環境・ヘッドライト。
- 影: 太陽の影ボックスは車追従の半径 45 m（進行方向へ 0.45 先行）→ 定点・俯瞰で車から遠いカメラでも、映る範囲（車周辺）には影がある。

### 1.6 描画・スクリーンショット（`src/render/Renderer.ts`、`src/ui/ResultScreen.ts`、`src/ui/ShareImage.ts`）

- `WebGLRenderer({ antialias: true })`、**`preserveDrawingBuffer` なし**。`render()` = `prePass`（ミラー RT）→ シーン → `overlays`（スピードライン、ミラー表示、視点クロスフェード）。
- **既存の `snapshot()`** が「`render()` を呼んだ直後、同じタスク内で `drawImage(gl.domElement)` して 2D キャンバスへコピー」することで `preserveDrawingBuffer` を回避している（リザルトのシェア画像背景）。フォトもこれを使う。ただし現状は**オーバーレイも写り込む**ので、撮影時はオーバーレイ（と `prePass`）を外すオプションが要る。
- シェア: `renderShareImage → canvas.toBlob('image/png')` を**タップ前に用意**しておき（ユーザー操作の有効期間を保つため）、スマホは `navigator.share({ files })`、PC は `<a download>`。ロゴ描画（`HIGHWAY` + `DRIFT ATTACK` 風）は `ShareImage.ts` 内の関数で、透かしに流用できる。
- DOM の HUD・名前タグはキャンバスに描かれないので、PNG には最初から入らない。
- 天候: `composeWeather(env, weather)` がメモ化された `{env, look}` を返し、`Renderer.setEnvironment / setWeatherLook`・`courseView.setWeather`・`rain.setWeather`・ヘッドライト・フロントガラスへ反映（**uniform と頂点色のみ、シェーダー再コンパイルなし**）。`Game.applyWeather()` 1 本で切り替わり、`weatherOverride`（セッション限り）の仕組みもある → フォトモードでの一時切替は既存経路で安全にできる。ただし現仕様は「走行中（READY / PLAYING / PAUSED）は天候を変えない」ので、フォトモードを明示的な例外とする。
- `courseView.cull(camera, cullFar)` はカメラ位置基準 → 俯瞰・定点でも正しく効く。

### 1.7 UI・入力の空き

- 使用中キー: 矢印・WASD（運転）、Space / Shift（ドリフト）、R G V O L M C Q P N T B、Enter、Esc。リプレイ中は運転しないので **Space・矢印・C は再割当て可能**（C はコース選択のガレージだが別ステート）。未使用: **Y H F J K X Z E I U、数字キー**。
- スマホ横（667×375、高さ 360〜430）: 下端は通常ステアパッド／ドリフト・ブレーキ（リプレイでは不要）、中央下に `.hud-mt`、上部は左上コース名・中央タイマー・右上 `[VIEW][AUTO][❚❚][↺]`。`@media (max-height: 500px)` 系のコンパクト指定と `env(safe-area-inset-*)` 変数が既にある。
- リザルトのボタン列（リトライ／次のコース／ゴースト／タイトル／ランキング）、コース選択カード（🏆 ボタンあり）、ランキングパネル（◀ コース ▶・モードタブ・行リスト）、ポーズメニュー（再開／リトライ／視点切替／設定／タイトル）に導線を足す。

---

## 2. リプレイ機能の詳細設計

### 2.1 再生対象と導線

| 対象 | 導線（PC キー） | データ | モード |
|---|---|---|---|
| 今の走り | RESULT「▶ リプレイ [Y]」、WRECKED のバナー下「▶ リプレイ」 | メモリの入力テープ＋同ランの位置記録 | 再シミュ（完全再現） |
| 自己ベスト（PB） | コース選択カードの「▶ PB」（[Y] で選択中コース）、ランキングパネルの自分の行 ▶ | localStorage の入力テープ（あれば）＋ PB ゴースト | テープあり: 再シミュ／なし（旧 PB）: 位置再生 |
| オンライン 1 位 | ランキングパネルの 1 位行「▶ 1 位の走りを見る」（[Y]） | `/v1/ghosts/<board>/<mode>`（`HDAZ`） | 位置再生（一般車なし） |

- ルーム対戦（`mpRace`）中・その RESULT からは不可（共有時計・他車の同期が絡むため。v1.8 対象外）。
- 1 位ゴーストが無い／オフライン／壊れている → ボタンを灰色表示「1 位の走りはまだありません」。PB の位置再生時はバー左上に「位置記録モード（一般車なし）」と表示。
- 別コースの走り（ランキングパネルで ◀ ▶ した先）を見る場合は、開始時にそのコースを `showCourse` し、終了時は**そのコースのコース選択画面へ**戻る（RESULT の文脈は捨てる。タイトルへ戻るのと同じ扱い）。同じコースなら元の画面へ `resume`。

### 2.2 記録データ: 入力テープ `HDAR`（新規、`src/gameplay/ReplayTape.ts`、純 TS）

```
'HDAR' | u16 format(=1) | u16 courseVersion | u8 mode | u8 driver(0 human / 1 bot) |
u32 trafficSeed | u8 bosoMode | u8 bosoPattern(255 = none) | u8 debugFlags | u8 skinIndex |
f64 throttle0 | f64 brake0 | f64 steer0 | u8 sideState0 (lastSide / leftWas / rightWas) |
u32 steps | u8 outcome(goal / dnf / crash / courseOut) | u32 timeMs | f32 endX | f32 endZ |
u16 idLength | courseId | RLE( u8 intent, varint runLength )...
```

- `intent` = bit0 アクセル（キー or AUTO アクセル）、bit1 ブレーキ、bit2 左、bit3 右、bit4 ドリフト。`Input.sample` のランプ処理を純関数 `rampDrive(state, intent, dt, rates)` に切り出し、**ライブ走行も再生も同じ関数を通す**（倍精度で完全一致）。
- 記録タイミング: `PlayingState.fixedUpdate` の `input.sample(dt)` 直後（timed ステップごと）。READY 中の事前ステア・アクセルは GO 時点の値をヘッダ `*0` に持つ。
- サイズ: 1 秒あたりの入力変化を 10〜25 回とみて **2〜5 KB/分（base64 3〜7 KB）**。60 秒の PB ゴースト（50 KB）より一桁小さい。
- 保存: 「今の走り」はメモリ（`Game.lastTape`、直近 1 本、モード・コース情報込み）。**PB 更新時のみ** `hda.v1.replay.<mode>.<courseId>` に保存（`setGhost` と同時、同じ courseVersion 破棄規則、容量エラーはメモリ保持）。
- 整合性: ヘッダの `timeMs / endX / endZ` と、再生中の位置記録との比較（2.5）で「現在のバージョンで再現できるか」を判定。チューニング変更などで再現がずれたら位置再生へ自動で切り替える（手動のバージョン番号管理は不要）。
- `?bot=1` 走行は `driver = bot` とし、再生時も `autoDrive()` を呼ぶ（入力列は空）。

### 2.3 再生用ステートとデータの流れ

```
RESULT / WRECKED / COURSE_SELECT ──suspend('replay')──▶ REPLAY ──resume()──▶ 元の画面
                                                         │
                       ReplaySession（純 TS、時刻・速度・モード・シーク計画）
                          │ live: replaySim.step(rampDrive(intent[i]))  ← 本物の RaceSim（別インスタンス）
                          │ pose: GhostPlayer（位置記録）＋ GhostKinematics（推定）
                          ▼
             Game: this.sim を replaySim に差し替え → 既存の描画・FX・音・HUD・カメラ経路
```

- 新ステート `ReplayState`（`src/states/ReplayState.ts`）:
  - `enter`: 元の `sim` を退避、`replaySim = new RaceSim(course, …, { trafficSeed, bosozoku })`、フラグ適用、`reset()`、GO 時の入力・ステア適用、`trafficView.setSim(replaySim.traffic)`、`fx.reset()`、`director.snap()`、タッチ操作パッドを隠し、リプレイバーを表示、ゴースト表示は OFF（`GhostView` / 1 位タグを隠す）。
  - `fixedUpdate`: live モードなら `stepRace(nextInput(), timed=true, { record: false })`（ゴースト記録しない）。ゴール到達後は `finishCruise()` で **FINISH_TAIL 2.0 s**、クラッシュ／コースアウト後は `IDLE` で **WRECK_TAIL 2.5 s**（演出は `wreckRun` から切り出した `wreckVisuals()` を呼ぶ。保存・プレイ回数は触らない）。末尾で自動一時停止。
  - `update`: キー／バー操作、速度（`timeFx` の代わりに `ReplaySession.speed` を simDt に掛ける。0 で一時停止）、シーク処理、HUD モード。
  - `exit`: `this.sim` と `trafficView` を元へ戻し、FX をリセット、元の画面の UI を再表示（`resultScreen.show` は呼び直さず `classList` で戻すだけ）。
- 速度変更は既存のスローモー経路と同じ（固定ステップ数が変わるだけ、補間 alpha で滑らか）。音は `a.timeScale` が既にスロー時のピッチ処理を持つ。一時停止中はエンジン音ミュート（PAUSED と同じ）。
- `Game.frame()` の R / G / V の全体処理から `replay` を除外。

### 2.4 シーク・コマ送り

| 操作 | 処理 |
|---|---|
| シークバーをドラッグ中 | **位置再生でプレビュー**（今の走り: `ghostRec` の 30 Hz 記録、PB: 保存ゴースト）。一般車は一時非表示、FX はリセット。即時に追従。 |
| 指／マウスを離す（目標 t） | t ＞ 現在: 現在から無音で早送り。t ＜ 現在: `replaySim.reset()` して 0 から早送り。**1 フレームあたり FF_BUDGET_MS = 4 ms** で分割実行し、追い付くまではプレビュー表示を継続（シーク中インジケータ）。追い付いたら live に戻す。 |
| ← / → | ±5 s（Shift で ±1 s）。上と同じ処理。 |
| 一時停止中の , / . | ∓1/30 s のコマ送り（前方は 4 ステップ進める、後方は早送りで再計算）。 |

- 早送り中は `emitStepEvents` を出さない（火花・音・ポップアップの暴発防止）。スキッド跡など過去の FX は消える（仕様として許容）。
- 位置再生モードではシークは常に即時（推定は純関数）。
- 将来の最適化（P5）: `RaceSim.snapshot()/restore()` で 2 秒ごとのキーフレームを持てば、後方シークも ≤ 240 ステップで済む。サブシステムが多い（car / tracker / run / timing / boost / miniTurbo / traffic / nearMiss / gates / damage / air / wallPin / bosozoku …）ので v1.8 では入れず、スマホ実測で遅い場合のみ着手する。

### 2.5 補間・エフェクト再現範囲

**再シミュレーション（入力テープ）**: ゲームプレイと同一。差分は「ゴーストを出さない」「記録・保存・送信しない」のみ。

**位置再生（`src/gameplay/GhostKinematics.ts`、純 TS）**: 位置列から `CarState` 互換の値を作り、既存の `CarView.sync` / `FxLayer.update` / カメラにそのまま渡す。

| 表現 | 推定方法 | 備考 |
|---|---|---|
| 位置・向きの補間 | 位置は Catmull-Rom（Hermite）、θ は最短弧の Hermite | 15 Hz でも 0.25x で角が出ない |
| 速度 vx, vz | 補間曲線の微分 | スピードメーター、FX の速度依存 |
| ヨーレート | θ の微分 | 車体ロール |
| スリップ角 β | 速度方向と heading の差（符号は `CarState.slip` の規約に合わせる） | スキッド・スモーク量、車体の向き |
| ステア角 | 非ドリフト: 自転車モデル `atan(yawRate·WB / v)` を最大舵角で正規化。ドリフト中: β と逆向きのカウンター量（係数は config）。いずれも 1 次ローパス | 前輪の切れ角、コックピットのハンドル |
| ドリフト火花・後輪スモーク・スキッド跡 | flags DRIFT ＋推定 β・速度 → `FxLayer`（`car.drifting` を立てる） | MT レベルの火花色は flags から |
| ブレーキランプ | flags BRAKE | そのまま |
| ブースト炎・アフターファイア | flags BOOST（ブースト包絡は立ち上がり／減衰を推定） | |
| ジャンプ姿勢 | flags AIR ＋ y の 2 階微分でピッチ | |
| 壁擦り火花 | **新規 flags bit6 SCRAPE**（新しく記録されたデータのみ） | 旧データ・現行 1 位は出ない |
| ダメージ煙（サバイバル） | **新規 flags bit7 DAMAGED**（HP < 最大） | 同上 |
| 一般車・暴走族・接触 | 出さない | シード不明（1 位）／旧 PB |
| スキン | PB: 現在装備中のスキン（テープにはスキン番号を持つ）、1 位: `default` | 1 位のスキンは Firebase に無い（追加不可） |
| エンジン音 | 推定速度・スロットル（加速度 > 0 をアクセルとみなす）で鳴らす | |

- bit6/7 の追加は `HDAG`/`HDAZ` のフォーマット番号を変えない（旧クライアントは無視、`data` 長も不変）。`ghostFlags()` に 2 引数追加、`GhostView` は何もしない。

### 2.6 リプレイカメラ

#### 2.6.1 種別

| キー | 名前 | 軌道 |
|---|---|---|
| 1 | AUTO（既定） | 中継ディレクター: TV → CINEMA → HELI → CHASE をショット長 3.5〜7 s で切替。ドリフト開始・MT 発射は CINEMA、ジャンプ・ギャップは TV / HELI、ニアミス・接触は CHASE を優先。同じ種別は連続させない。ショット間はハードカット（中継らしさ、クロスフェードの追加描画なし）。 |
| 2 | CHASE | 既存 `CameraRig`（揺れは `shakeScale × 0.5`） |
| 3 | COCKPIT | 既存 `CockpitCam`（`setMeshMode('cockpit')`） |
| 4 | TV（トラックサイド定点） | 事前計画した定点から車を追う。距離に応じて FOV を変え、車の見かけの大きさを一定（画面高の 12〜18%）に保つ。車が定点の担当区間を抜けたら次の定点へカット。 |
| 5 | CINEMA（低角度サイド追従） | 車の横 4.5 m・高さ 0.7 m・やや前方から車を見る。オフセットは車の向きではなく**トラックの座標系**で平滑化（ドリフトで振り回されない）。横の余裕が無い側では反対側へ回る／内側へ寄せる。ゆっくり前後に流す（φ を ±25° で往復）。 |
| 6 | HELI（俯瞰） | 高さ 28 m・後方 18 m、俯角 ≥ 35°（地平線を映し過ぎない＝フォグカリングが効き描画が軽い）、FOV 35°、車の進行方向へ少し先行して見る。 |

- PC: `C` で順送り（Shift+C で逆）、`1`〜`6` で直接選択。スマホ: バーの「🎥 AUTO」ボタンで順送り。切替時に上中央へカメラ名を 1.2 s 表示。
- 実装: `src/camera/ReplayCamera.ts`（three）が種別ごとのショットを計算し、`CameraDirector.override` 経由でカメラへ書く（CHASE / COCKPIT は従来どおりディレクターが処理）。軌道と判定は純 TS（`src/camera/replayShots.ts`、`src/camera/cameraGuard.ts`）。

#### 2.6.2 定点の事前計画（`planTrackside(track, env)`、純 TS、コースごとにキャッシュ）

1. 候補を `SPACING = 70 m` ごとに置く。カーブではアウト側（`kappa` の符号）、直線は左右交互。高さは都市 3〜6 m（ポールカメラ）、峠は谷側が開けていれば谷側。
2. 横位置は**デッキ／路面の内側**（壁線 − 0.8 m）を基本とする（都市でビル・橋脚に入らない、峠で樹木に入らない）。峠で谷側の地形が低く開けている場合のみ壁線外 ≤ 3.5 m（樹木回廊 4 m の内側）を許す。
3. 各候補をガードで検査（2.6.3）し、担当区間（候補の前後 ±60 m）の車の軌跡（コース中心線＋レーン幅の左右端）に対して**視線**をサンプル検査（地形・上層デッキ・ガントリー板で遮られない）。遮られる区間は担当から外し、穴が開いた区間は隣の定点で埋める／埋まらなければ CINEMA にフォールバック。
4. 全 4 コースで「全区間がいずれかの定点（またはフォールバック）でカバーされる」ことをテストで保証。

#### 2.6.3 共通ガード（`cameraGuard.ts`、純 TS、毎フレーム／事前計画の両方で使用）

| 対象 | 判定 | 対処 |
|---|---|---|
| 路面・地形（全コース、特に MOONRIDGE の斜面） | 既存 `clearCamera`（直下＋RING＋車への視線） | 持ち上げ、上げ過ぎなら車側へ引き寄せ |
| 壁・欄干 | `project(x,z)` の d が `wallLeft + m … wallRight − m` | 低い視点（CINEMA・オービット低空）は内側へクランプ |
| ビル（都市） | 中心線からの距離 ≤ `CORRIDOR_HALF − 2 m`（= 14 m）、または高さが周辺ビル高より上 | 回廊内へクランプ |
| 上層デッキ（SKYLINE の JCT ループ・ランプ） | `decksCovering` で真上にデッキがある場合 `y ≤ deckY − THICKNESS − 0.6 m`。車がデッキ下にいるとき HELI の視線がデッキを貫く | 天井下へ下げる。HELI は「車が覆われている間」CINEMA へ自動カット |
| ガントリー（7 m）・街灯（6.5 m）・橋脚 | 既知の位置（START / CP / GOAL の s、`lampPlacements`）を半径 1.5〜2 m の円柱として扱う | 押し出し。定点候補からは除外 |
| 樹木（峠） | 壁線から 4 m より外かつ低空（地面＋樹高上限＋2 m 未満） | 回廊内へクランプ（高空なら許可） |
| 一般車 | 低い視点のみ車体中心 2.5 m 以内を禁止 | 高さを上げる |
| 不連続 | ガードによる補正で 1 フレームに 3 m 以上動いた | 滑らかに追わずハードカット扱い（すり抜けが映らない） |
| 霧 | HELI・TV の車までの距離を `fogFar × 0.45` 以下に | 距離を詰める（霧の中で車が消えない） |

- ガードは `HeightFn`／トラック関数／障害物リストを引数で受ける純関数にし、Three.js を import しない（`introPath.ts` と同じ作法）。障害物リストはコース読込時に `CourseView` から平データで渡す。

### 2.7 UI レイアウト

#### 2.7.1 共通（`src/ui/ReplayBar.ts`、DOM）

```
┌───────────────────────────────────────────────────────────────┐
│[✕] REPLAY ● BAYSIDE HIGHWAY  PB 1:02.345            (上中央: CAM 名トースト) │
│                                                               │
│                         （3D 画面）                            │
│                                                               │
│[▶] 0:23.4 ━━━━━━━━●━━━━│━━━━│━━━━ 1:02.3 [1x][🎥 AUTO][HUD][📷]│  ← 下端バー
└───────────────────────────────────────────────────────────────┘
```

- 下端バー: PC 52 px、`max-height: 500px` で 44 px、`max-height: 400px` で 40 px。`env(safe-area-inset-*)` を加算。半透明の下向きグラデーション。
- シークバー: 当たり判定 32 px（見た目は 4 px の線＋14 px のつまみ）、CP の目盛り、末尾（ゴール／クラッシュ）マーカー。再シミュ追い付き中は細い点滅。
- 再生中は**最後の操作から 3 s で自動非表示**（一時停止中は出しっぱなし）。非表示中は左上に小さく「REPLAY ●」だけ。画面の空き部分をタップでバー表示／非表示、左右 1/3 のダブルタップで ∓5 s。
- 幅 667 px での配分: ▶ 40 + 時刻 56 + シーク ≥ 220 + 速度 40 + カメラ 72 + HUD 40 + 📷 40 + 余白 ≈ 560 px（640 px 未満の端末では HUD ボタンを速度ボタンの長押しメニューへ畳む）。
- 上部: 左上 [✕ 終了]（40 px）＋ REPLAY バッジ＋コース名＋対象（「今の走り」「PB 1:02.345」「👑 1ST 名前 1:01.234」「位置記録モード（一般車なし）」）。右上は空ける（ゲーム HUD の速度計・タイマーと重ねない）。
- HUD 切替（`H` / [HUD]）: ①REPLAY UI のみ（既定）②ゲーム HUD も表示（タイマー・速度計・スプリット・ポップアップ。`.hud-mt` はバーの上へ逃がす）③なし（クリーン、バーも隠す。タップ／マウス移動で戻る）。
- タッチの運転パッド・右上 `[VIEW][AUTO][❚❚][↺]` はリプレイ中は非表示。

#### 2.7.2 PC キー

| キー | 動作 |
|---|---|
| Space / K | 再生・一時停止 |
| ← / → | −5 s / +5 s（Shift で 1 s） |
| , / . | 一時停止中のコマ送り（1/30 s） |
| ↑ / ↓ | 再生速度 上げ／下げ（0.25 / 0.5 / 1 / 2） |
| Home / End | 先頭／末尾 |
| C / Shift+C、1〜6 | カメラ切替 |
| H | HUD 切替 |
| X | フォトモード（当初案 F。F は全画面切替と衝突） |
| Esc | リプレイ終了 |

### 2.8 設定値（`src/config/replay.ts`、新規）

`SPEEDS [0.25, 0.5, 1, 2]`、`SEEK_STEP 5`、`SEEK_FINE 1`、`FRAME_STEP 1/30`、`BAR_HIDE 3`、`FF_BUDGET_MS 4`、`FINISH_TAIL 2.0`、`WRECK_TAIL 2.5`、`DIVERGE_TOL 0.5 m`、`STORAGE_PREFIX 'hda.v1.replay.'`、`CAM`（`TRACKSIDE: SPACING 70, HEIGHT_CITY [3, 6], HEIGHT_TOUGE [2.5, 8], COVER 60, APPARENT [0.12, 0.18], FOV [12, 45]`、`CINEMA: SIDE 4.5, HEIGHT 0.7, AHEAD 1.5, SWAY_DEG 25, LAG 0.35`、`HELI: HEIGHT 28, BACK 18, MIN_PITCH 35, FOV 35`、`AUTO: SHOT [3.5, 7]`）、`GUARD`（`WALL_MARGIN 0.8, CITY_CORRIDOR 14, TOUGE_OUTSIDE 3.5, TREE_CLEAR 2, CEIL_MARGIN 0.6, POLE_R 1.8, CAR_CLEAR 2.5, CUT_JUMP 3, FOG_SHARE 0.45`）、`KINEMATICS`（ステア推定のローパス時定数・カウンター係数）。

---

## 3. フォトモードの詳細設計

### 3.1 入口・状態

- 入口: リプレイ中（バーの 📷 / `X`）と**ソロ走行の一時停止中**（ポーズメニュー「📷 フォトモード [X]」）。ルーム対戦はポーズが無いので不可。
- FSM のステートは増やさない（PAUSED は既に suspend を使っており 1 段まで）。`PhotoMode` コントローラ（設定メニューと同じ「開いている間は入力を先取りするオーバーレイ」方式）として `Game.frame()` の先頭で処理する。開いている間、`simDt = 0`（世界は止まる）。雨筋などの視覚時間だけ進む。
- 入るとき: 現在のカメラ姿勢から開始（いきなり飛ばない）、コックピット表示中なら外装モデルへ切替（`setMeshMode('chase')`）、ゴースト・名前タグ・スピードライン・ミラーを隠す、エンジン音ミュート。出るとき: すべて元に戻し、天候も元へ戻す。

### 3.2 オービットカメラ（`src/camera/photoOrbit.ts` 純 TS ＋ `PhotoCam.ts`）

- 注視点 = 自車中心＋高さオフセット（0.6 m 既定、−0.3〜+2.5 m）。パラメータ: 方位 yaw（制限なし）、仰角 pitch（−5°〜85°）、距離（2.5〜25 m）、FOV（15°〜90°、既定は入った時のカメラの FOV）。
- 操作:

| 操作 | PC | タッチ |
|---|---|---|
| 回転 | 左ドラッグ | 1 本指ドラッグ |
| 距離 | ホイール | ピンチ |
| 注視点の高さ | 右ドラッグ上下 / Q・E | 2 本指を揃えて上下にスライド |
| FOV | Shift+ホイール / `[` `]` | 画面右端の縦スライダー |
| リセット | R | [↺] ボタン |

- 入力は目標値を変え、表示値は時定数 0.08 s で追従（指の震えを吸収）。
- **貫通制限**: 毎フレーム `cameraGuard`（2.6.3 と同じ関数）で補正。オービットでは「車へ向かって引き寄せる」方向の補正を優先（壁・回廊・天井・地形に当たったら距離を詰める）。地面のクリアランスは低い視点でも撮れるよう 0.3 m（走行カメラの 1.2 m より小さい）。都市は中心線から 14 m（ビル手前）まで、峠は壁線外 3.5 m まで（それより外は樹高上限＋2 m 以上の高さのときだけ許可）。上層デッキ下では天井の 0.6 m 下まで。

### 3.3 UI（`src/ui/PhotoUi.ts`）

```
┌───────────────────────────────────────────────────────────────┐
│[✕ 戻る]                        [☀][🌧][🌫]  [透かし ON] [👁 UI]     │
│                                                          ┃FOV  │
│                         （3D 画面）                      ┃     │
│                                                          ┃ (📷)│ ← シャッター（右手親指）
│                                                          ┃     │
│  ドラッグ: 回転 / ピンチ: 距離 / 2 本指上下: 高さ   [↺]          │
└───────────────────────────────────────────────────────────────┘
```

- シャッター 56 px（高さ 360 px でも縦中央に収まる）、FOV スライダーはシャッターの左に縦 40%。上段ボタンは 40 px。操作ヒントは最初の 4 s だけ表示。
- [👁 UI] / `H`: UI を完全に隠す（画面をタップ／マウス移動で戻る）。**PNG にはどのみち DOM UI は入らない**（キャンバスだけを読む）ことをヒントに明記。

### 3.4 PNG キャプチャ（`src/ui/photoCapture.ts`）

1. `Renderer.snapshot({ overlays: false, prePass: false, scale })` — 既存 `snapshot()` を拡張。描画直後に同じタスク内で 2D キャンバスへコピーするので `preserveDrawingBuffer` 不要。`scale > 1`（高解像度、P5・PC のみ）は `setPixelRatio` を一時的に上げて描画→コピー→戻す（長辺 3840 px・`maxRenderbufferSize` 以下に制限、失敗時は等倍）。
2. 2D キャンバス上で透かしを描く（3.5）。
3. `toBlob('image/png')` → **プレビューシート**（撮った画像のサムネイル＋[保存][共有][閉じる]）。共有は 2 回目のタップで行うので、`navigator.share` のユーザー操作の有効期間を確実に満たす。
4. 保存: PC は `<a download="HDA_<courseId>_<yyyymmdd-hhmmss>.png">`。スマホは `navigator.canShare({ files })` が真なら共有シート（「画像を保存」も選べる）。どちらも不可（iOS のホーム画面 PWA 等）ならプレビュー画像を大きく表示し「長押しで保存」。
5. シャッター時に 0.15 s の白フラッシュとシャッター音（既存 SFX 系、音量設定に従う）。

### 3.5 透かし（ウォーターマーク）

- 選択肢: **ON（ロゴ＋コース名＋タイム）**／ロゴのみ／OFF。設定として保存（`settings.photoWatermark`）。
- 位置: 右下（車が中央下に来やすいので左下も選べる）。余白は画像の短辺 × 3%。ロゴの高さは短辺 × 4.5%（最小 18 px）、不透明度 0.85、薄い影。
- 内容: 1 行目 `HIGHWAY DRIFT ATTACK` ロゴ（`ShareImage.ts` の描画関数を切り出して共用）、2 行目 `BAYSIDE HIGHWAY  ·  1:02.345`（リプレイ: そのランの記録／DNF・クラッシュは `DNF`・`CRASH`、1 位の走り: `👑 名前 1:01.234`、走行中のポーズ: コース名のみ）。
- レイアウトは純関数 `watermarkLayout(w, h, opts)` で矩形を計算し、縦長・横長・19.5:9 のどれでも画像内に収まることをテストする。

### 3.6 天候の一時切替

- フォトモード内のタブ [☀][🌧][🌫]（`T` で順送り）。`Game.setPhotoWeather(w)` が既存の `applyWeather()` 経路を一時上書きで呼ぶ（**uniform のみ、再コンパイルなし**）。保存しない。退出時に元の天候へ戻す。
- 雨: 路面の濡れ色・ヘッドライト／街灯の強調・雨筋（カメラ追従なのでオービットでも周囲に出る）・影の停止がそのまま効く。雨筋は視覚時間で動き続ける（撮った 1 枚は止まって写る）。雨音はフォトモード中ミュート。水しぶき（後輪の `Smoke`）は世界が止まっているので出ない。
- 霧: fogNear / Far 短縮で遠景が溶け、発光体（テールランプ・反射材）は `fogResist` で浮かぶ。オービット距離 25 m でも車は見える（最も濃い MOONRIDGE 夜霧でも fogNear 12 m / 50 m で霧量 0.19 程度＝SPEC_WEATHER 3.4 F-3）。
- 昼夜はコース固有（MOONRIDGE のみ夜）のまま。時刻変更は対象外。

---

## 4. 変更・新規作成ファイル一覧

### 新規

| ファイル | 内容 |
|---|---|
| `src/config/replay.ts` | 2.8 の数値（速度・シーク・尾・カメラ・ガード・推定） |
| `src/config/photo.ts` | オービット範囲・操作感度・透かしレイアウト・ファイル名・高解像度上限 |
| `src/gameplay/DriveIntent.ts` | `rampDrive()`（`Input.sample` のランプを純関数化）、intent ビット |
| `src/gameplay/ReplayTape.ts` | `TapeRecorder`、`HDAR` encode / decode、RLE |
| `src/gameplay/GhostKinematics.ts` | Hermite 補間、速度・ヨー・スリップ・ステア推定（`CarState` 互換出力） |
| `src/gameplay/ReplaySession.ts` | 再生時刻・速度・一時停止・シーク計画・live / pose 切替・ずれ検出 |
| `src/camera/cameraGuard.ts` | 壁・回廊・天井・地形・樹木・障害物・視線・カット判定（`cameraClearance` を内部で使用） |
| `src/camera/replayShots.ts` | TV 定点計画、CINEMA / HELI の軌道、AUTO の選択ロジック |
| `src/camera/photoOrbit.ts` | オービット計算・制限・ピンチ／ドラッグの換算 |
| `src/camera/ReplayCamera.ts` / `PhotoCam.ts` | three のカメラへ適用（平滑化・FOV・カット） |
| `src/states/ReplayState.ts` | REPLAY ステート |
| `src/ui/ReplayBar.ts` / `PhotoUi.ts` / `photoCapture.ts` / `watermark.ts` | 操作バー、フォト UI、撮影・保存・共有、透かしレイアウトと描画 |
| `tests/replayTape.test.ts` ほか（6 章） | |

### 変更

| ファイル | 変更点 |
|---|---|
| `src/core/Input.ts` | ランプを `rampDrive()` 経由に、現在の intent を公開 |
| `src/core/Game.ts` | テープ記録、`lastTape`、`replay` 登録、`sim` 差し替え／復元、`stepRace` の record / silent オプション、`wreckRun` の演出切り出し、R / G / V 除外、`PhotoMode` の入力先取り、`setPhotoWeather`、カメラ override 呼び出し、ゴースト flags bit6/7 |
| `src/gameplay/Ghost.ts` | `GHOST_FLAG.SCRAPE / DAMAGED`、`ghostFlags()` 引数追加（フォーマット番号は据え置き） |
| `src/camera/CameraDirector.ts` | `override`（外部カメラ中は rig の更新だけ続ける）、フォト用の `setMeshMode` 退避／復帰 |
| `src/render/Renderer.ts` | `snapshot({ overlays, prePass, scale })` |
| `src/render/CourseBuilder.ts` | カメラ用の障害物データ（ガントリー s、街灯位置、回廊幅、樹木回廊）を平データで公開 |
| `src/save/SaveStore.ts` | `getReplay / setReplay`（courseVersion 破棄・容量フォールバックはゴーストと同じ）、`photoWatermark` 設定 |
| `src/ui/ResultScreen.ts` / `Hud.ts`（WRECKED バナー） / `CourseSelect.ts` / `RankingPanel.ts` / `PauseMenu.ts` | 導線ボタン（▶ リプレイ、▶ PB、▶ 1 位、📷） |
| `src/ui/TouchControls.ts` / `Hud.ts` | リプレイ中の非表示・HUD モード、`.hud-mt` 位置 |
| `src/ui/ShareImage.ts` | ロゴ描画関数の切り出し（透かしと共用） |
| `src/ui/styles.css` | `.replay-bar`、`.photo-ui`、コンパクト高さの指定 |
| `src/states/ResultState.ts` / `WreckedState.ts` / `CourseSelectState.ts` | `Y` キーで `fsm.suspend('replay')` |
| `src/online/setup.ts` | ランキングパネルからの 1 位観戦（`topGhost.fetch(…, includeOwn = true)`） |
| `docs/SPEC.md` / `docs/TASKS.md` | 1.2 状態一覧・5.5・9.4 へ参照追記、タスク追加（実装時） |

**変更しない**: `database.rules.json`、`topGhost.ts` の `HDAZ` フォーマット、ランキング送信処理、`physics/` の挙動。

---

## 5. 実装順（目安）

1. **P1 テープと再シミュ**: `DriveIntent` / `ReplayTape` / `Input` 置換 → 決定性テスト（4 コース）→ `ReplayState`（live のみ）＋最小バー＋CHASE / COCKPIT ＋ RESULT / WRECKED 導線。
2. **P2 位置再生**: `GhostKinematics`、PB（旧データ）・1 位の観戦、コース選択／ランキング導線、シークのプレビュー＋分割早送り。
3. **P3 カメラ**: `cameraGuard`、TV / CINEMA / HELI / AUTO、4 コースの検証テスト。
4. **P4 フォトモード**: オービット、撮影・保存・共有、透かし、天候一時切替、ポーズからの入口。
5. **P5 仕上げ（任意）**: flags bit6/7、高解像度撮影、`RaceSim` スナップショットによる高速シーク（スマホ実測次第）。

---

## 6. テスト計画

### 6.1 単体（Vitest、WebGL なし）

| テスト | 内容 |
|---|---|
| `driveIntent.test.ts` | `rampDrive` が旧 `Input.sample` と全パターン（同時押し・切返し・AUTO アクセル・ブレーキ優先）で**ビット単位一致** |
| `replayTape.test.ts` | encode / decode 往復、壊れたデータ・別コース・別バージョンの拒否、RLE サイズ上限（60 秒 ≤ 8 KB） |
| `replayDeterminism.test.ts` | 4 コース × 2 モード × 暴走族あり／なしで、オートパイロット＋疑似入力をテープ化 → 再生 → `timeMs`・終点・`run`・HP・スプリットが完全一致。クラッシュ／コースアウト／DNF も含める。READY 中の事前ステアありのケース |
| `replaySession.test.ts` | 速度切替、一時停止、前方／後方シークの計画（分割数・予算）、尾（FINISH / WRECK）、ずれ検出で pose へ切替 |
| `ghostKinematics.test.ts` | 実走 → `HDAG`（30 Hz）/`HDAZ`（15 Hz）→ 推定値と実際の `CarState` を比較（速度 ±1.5 m/s、スリップの符号一致率 ≥ 95%、ステアの符号一致率 ≥ 90%）、補間が連続（C1） |
| `ghost.test.ts` / `topGhost.test.ts`（追記） | bit6/7 を立てても旧デコーダ・`data` 長・`MAX_CHARS` が不変 |
| `cameraGuard.test.ts` | 壁・回廊・天井（SKYLINE の JCT 下）・地形・樹木・円柱障害物の各補正、カット判定 |
| `replayShots.test.ts` | **全 4 コース**: TV 定点がすべてガードを満たす、全区間がカバーされる、担当区間の視線が地形・上層デッキで遮られない。ボット走行の全フレームで CINEMA / HELI が地面下・天井内・回廊外に出ない、カット以外で 1 フレーム 3 m 以上跳ばない |
| `photoOrbit.test.ts` | 角度・距離・FOV の制限、ピンチ／ドラッグ換算、ガードで距離が詰まる方向に補正 |
| `watermark.test.ts` | 16:9・19.5:9・4:3・縦長で矩形が画像内、最小サイズ、OFF / ロゴのみ / 全部 |
| `saveStore.test.ts`（追記） | テープの保存・courseVersion 破棄・容量エラー時のメモリ保持 |
| `menus.test.ts` / `stateMachine`（追記） | RESULT → `suspend('replay')` → `resume` で `ResultState.enter` が再実行されない（ランキング送信 0 回）、`replay` 中に R / G / V が効かない |

### 6.2 手動確認（`npm run dev`）

- 4 コースそれぞれで完走 → リプレイ → 全カメラを切替（特に MOONRIDGE の斜面側・ヘアピン、SKYLINE の JCT ループ下、MIDTOWN / BAYSIDE のガントリー・街灯付近）。
- クラッシュ・コースアウト・ギャップ落下のリプレイ、サバイバルのダメージ煙。
- PB（テープあり／旧データ）と 1 位の観戦、オフライン時の表示。
- スマホ横（高さ 360 / 375 / 430）でバーの押しやすさ・自動非表示・セーフエリア、ダブルタップ、シークの体感（スマホでの後方シーク時間を `?debug=1` に表示して実測）。
- フォト: 回転・ピンチ・高さ・FOV、壁際／デッキ下／斜面での貫通なし、晴れ／雨／霧、透かし 3 種、PC 保存、Android 共有シート、iOS Safari / ホーム画面 PWA の保存。
- `?debug=1` の draw calls: HELI・TV で通常走行比 +20% 以内。

---

## 7. 決定事項（Q1〜Q5 すべて A で確定）

> **確定**: Q1 = A（入力テープ＋再シミュ、ずれたら位置再生へ自動フォールバック）／Q2 = A（既存 `HDAZ` の位置再生、Firebase のデータ構造・ルールは変更しない）／Q3 = A（完走・DNF・クラッシュ／コースアウトを再生可、メモリに直近 1 本、localStorage は PB 更新時のテープのみ）／Q4 = A（リプレイ中＋ソロの一時停止中、ルーム対戦は不可）／Q5 = A（透かし既定 ON・右下・ロゴ＋コース名＋タイム、画像は画面解像度）。以下は検討時の選択肢（記録として残す）。

### Q1. 自分の走りの再生方式
- **A（推奨）**: 入力テープ（1 byte/step、3〜7 KB/分）＋本物の `RaceSim` で再シミュレーション。一般車・接触・火花・ダメージまで完全再現。再現がずれた場合は位置記録へ自動フォールバック。
- B: 位置記録のみ（`HDAG` を 60 Hz 化＋ステア・スリップ等を追加）。実装は単純だが一般車が出せず、ファイルも 3 倍以上になる。

### Q2. オンライン 1 位の走りのデータ
- **A（推奨）**: 既存 `HDAZ`（15 Hz 位置）をそのまま使う位置再生。**Firebase のルール・パス・サイズ上限は一切変えない**。一般車なし、スキンはデフォルト、ステア等は推定。
- B: 新パス `/v1/replays/<board>/<mode>` に入力テープ（≈ 5 KB）とスキンを追加し、1 位も完全再現。ルール追加とデプロイが必要。

### Q3. 「今の走り」の対象と保存
- **A（推奨）**: 完走・DNF・クラッシュ／コースアウトすべて見られる。保持はメモリの直近 1 本のみ。localStorage への保存は PB 更新時のテープだけ。
- B: 完走のみ。
- C: 直近 N 本（例: 5 本）を localStorage に残し、あとから見返せる。

### Q4. フォトモードに入れる場面
- **A（推奨）**: リプレイ中＋ソロ走行の一時停止中（ルーム対戦は不可）。
- B: リプレイ中のみ（ポーズ中のカメラ・天候切替を持ち込まず実装を小さくする）。

### Q5. 透かしの既定と画像サイズ
- **A（推奨）**: 透かし既定 ON（右下・小さく・ロゴ＋コース名＋タイム）、画像は画面解像度（端末の表示解像度そのまま）。高解像度（×2）は PC のみ後日オプション。
- B: 透かし既定 OFF、画像サイズ同じ。
- C: 透かし既定 ON ＋ 初版から高解像度オプションを入れる。
