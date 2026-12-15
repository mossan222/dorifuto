# SPEC: 1 人称の後方確認（接近レーダー / 簡易ミラー）＋ 天候バリエーション（晴れ / 雨 / 霧）（v1.7 案）

> 状態: **実装済み（v1.7）**。7 章の確認事項は **Q1〜Q5 すべて A で確定**（2026-12-15）。実装上の差分は 8 章。
> 関連: docs/SPEC.md 5.6（保存）、6.4（スピードライン）、7（サウンド）、9.1–9.2（HUD）、9.5（コース選択）、10.4（非機能要件）、15（ランキング）、16（ルーム対戦）、SPEC_TOUGE_COURSE 3.5（環境プリセット・疑似ヘッドライト）、SPEC_COCKPIT_AND_INTRO_CAM 2.3 / 2.7 / 2.10（1 人称のレイアウト・内装・視点 UI）。

---

## 0. 要約

| 項目 | 方針 |
|---|---|
| 後方確認の方式 | **ハイブリッド（候補 C）**。既定は **後方接近レーダー（DOM、WebGL 追加コスト 0）**。設定で **簡易ミラー**（低解像度 RT・3 フレームに 1 回描画・景観を間引く）を選べる。ミラー選択中に重いと判定したらレーダーへ自動フォールバック。 |
| レーダーの対象 | ルーム対戦のライバル（スロット色）、PB / 1 位ゴースト（シアンの中抜き、警告色にはしない）、一般車・暴走族（**接近中または並走時だけ**）。 |
| レーダーの配置 | 左上のコース名＋進捗バーの直下に「REAR」パネル（128×40 px / PC 160×50 px）＋ 並走・急接近時だけ画面左右端中段（縦 46–64%）に細いエッジ警告。タイマー・VIEW ボタン・速度計・中央上の一時バナーと重ならない。 |
| 天候 | `weather: 'clear' \| 'rain' \| 'fog'`。コース選択画面の天候タブ（`[T]`）と設定メニューから選択、保存。背景のデモ走行で即プレビュー。 |
| 物理 | **見た目・音のみ（物理・タイム計測・一般車スケジュールは不変）**。記録・ゴースト・ランキングは天候で分けない。 |
| 描画の仕組み | 既存の「環境プリセット（day / night）」に天候の上書きを合成した `EnvPreset` を `Renderer.setEnvironment` に渡す（**uniform と頂点色だけ → 再コンパイルなし**）。フォグは既存の線形 `THREE.Fog` のまま（`FogExp2` への切替は全マテリアル再コンパイルになるので採らない）。 |
| 雨 | カメラ追従の雨筋（`LineSegments` 1 本、GPU で落下アニメ）、路面を暗く（マテリアル色 uniform）、夜はナトリウム灯の光だまり・ヘッドライトを強め「濡れ反射」に見せる、自車後輪の水しぶき（既存 `Smoke` 流用）、**1 人称でフロントガラス水滴＋自動ワイパー（シェーダー 1 枚）**、雨音ループ＋ワイパー SE。曇天なので**影を切り、影パスを止める**（＝スマホではむしろ軽くなる）。 |
| 霧 | 線形フォグの near / far を短縮、空をフォグ色に。テールランプ・反射材・路面標示など**発光系だけフォグを弱める共有 uniform（`fogResist`）**で「霧の中に灯りが浮かぶ」。視認距離は「走れる」下限を数値で保証（3.4）。フォグカリングが効く分だけ軽くなる。 |
| 追加ドローコール | レーダー 0 / ミラー +1（＋3 フレームに 1 回の後方パス）/ 雨 +2〜3（影パス停止で差し引きマイナス）/ 霧 0（遠景シルエット・星を消して −6〜−9）。 |
| オンライン | ランキング・ルームのデータ／ルール／プロトコルは**変更なし**。ルーム対戦の天候は各自のローカル設定（7 章 Q4）。 |

---

## 1. 既存コードの調査結果

### 1.1 `src/render/Renderer.ts`

- `WebGLRenderer({ antialias: true })`、ACES Filmic、`PCFShadowMap`、太陽 `DirectionalLight` 1 灯（影あり、車追従・テクセルスナップ）＋ `HemisphereLight` 1 灯。**ライト構成は全コース固定**。
- フォグは **`THREE.Fog`（線形、three の実装は `smoothstep(near, far, depth)`）**。依頼文の `FogExp2` は現状使っていない。フォグ種別を切り替えるとプログラムが変わり全マテリアル再コンパイルになるため、天候でも線形のまま near / far / color だけ動かす。
- 空はインスタンス 1 つの頂点色ドーム（`paintSky`）。地平色＝フォグ色＝背景色で、遠景がフォグに溶ける設計。
- `setEnvironment(env)` が「色・強度・フォグ距離・影の濃さ（`shadow.intensity`）・影マップ更新の有無（`shadowMap.autoUpdate`）・露出」を **uniform／頂点色のみで** 切り替える。**`env === this.env` の同一性チェック**があるので、天候合成後のプリセットはメモ化して同じ参照を返す必要がある。
- `overlays: OverlayPass[]` がシーン描画後に `autoClear=false` で順に描かれる（スピードライン、視点クロスフェード）。**ミラーの表示クアッドはここに 1 枚追加すれば済む**。
- `warmup()` が起動時にシーン・オーバーレイ・別コースのグループを `compileAsync` する。**新規マテリアル（雨筋・水滴・ミラー表示）はこの時点でシーンに入れておく**（既存 `HeadlightPool` と同じ扱い）こと。
- `fogFar` ゲッターがフォグカリング（`FogCull.ts`）の遠端に使われる → 霧で far を縮めると**都市・峠チャンクの非表示が増えて軽くなる**。
- `render()` は `gl.info` を両パス分数える（`?debug=1` の draw calls）。

### 1.2 `src/config/environment.ts`

- `EnvPreset`（空 3 色・グロー方向/強さ・fogNear/Far・半球光・太陽色/強度・`shadowIntensity`・`shadowUpdate`・`exposure`・`headlights`）と `ENVIRONMENTS.day / night`。コースは `scenery.env` で選ぶ（MOONRIDGE だけ `night`）。
- 天候はこのプリセットに**上書きを合成する関数**として足すのが最小変更（2.1）。

### 1.3 `src/render/CockpitView.ts` / `car/cockpitInterior.ts`（SPEC_COCKPIT 2.3 / 2.7）

- 内装 4 メッシュ（interior / steering / needle / emissive）、+4 DC、1 人称時は外装の見えない部品を隠して差し引き −7 DC。
- ピッチは画面ごとに解かれ、**コンパクト（高さ ≤ 430 px）では内装が画面下 18%、水平線は上から 47–49%**。ルームミラーは「画面外になるので作らない」と決めてある → **3D の車内ミラーは置けない**。後方表示は HUD 側（DOM または画面固定オーバーレイ）で行う。
- 車体の窓ガラスは外向き片面（車内からは裏面カリングで消える）。フロントガラスの内側に**水滴クアッドを 1 枚足す余地**がある（内装と同じ `cockpit` グループ配下、1 人称時のみ可視）。

### 1.4 `src/ui/Hud.ts` / `src/ui/styles.css`（スマホ横 667×375 の実測レイアウト）

| 位置 | 要素 | 縦方向（375 px 時） |
|---|---|---|
| 左上 | `.hud-tl`（コース名＋進捗バー、幅 `min(300px, 30vw)`） | 14〜約 55 px |
| 中央上 | `.hud-top`（タイマー・PB・注記）、その下に一時表示が密集: `.hud-split`(64 px)、`.hud-boso` / `.hud-gap`(17%)、`.hud-wrong`(22%)、`.popups`(27%)、`.hud-center`(38%) | 12〜約 120 px は**混雑** |
| 右上 | `.touch-top`（`[VIEW][AUTO][❚❚][↺]` 48 px、≤700 px 幅で 44 px） | 10〜58 px |
| 右上下 | 速度計（タッチ時 scale 0.62、top 76 px）＋その左に `.hud-ghost`(100 px)、MP 時 `.hud-mp`(66 px〜) | 76〜約 170 px |
| 左右中段 | `.hud-pin`（壁ピンゲージ、壁側、x=18 px、top 38%） | 約 140〜280 px（壁接近時のみ） |
| 左下 / 右下 | ステアパッド（高さ `min(130px, 30vh)`）/ ドリフト・ブレーキ | 約 249 px〜下端 |
| 中央下 | `.hud-mt`（MT ゲージ） | 下端から 18 px |

- **空いている場所**: 左上の進捗バー直下（左端 18 px、縦 60〜約 110 px）と、左右の画面端 8 px 幅の中段（縦 46〜64%）。1 人称ではどちらも空・遠景・A ピラーにかかり前方の道路を隠さない。
- HUD は DOM 書き込みをキャッシュで間引く方式（`set` / `style`）。レーダーも同じ方式で ≤ 20 Hz 更新にする。

### 1.5 コース選択 UI（`ui/CourseSelect.ts`、`states/CourseSelectState.ts`）

- 上段にモードタブ（TIME ATTACK / SURVIVAL、`↑↓ / W S / M`）、カード 4 枚（`← → / A D`）、下段ボタン（タイトル / 設定 `[O]` / ガレージ `[C]` / ランキング `[L]`）。背景ではデモ走行が描かれている。
- 未使用キー: `T`（天候=Tenki に充てる）、E / F / H / I / J / K / U / X / Y / Z。
- 天候タブはモードタブの下に 1 行追加するのが最小変更。高さ ≤ 500 px のメディアクエリでタブを小さくし、カード列が押し出されないこと（3.6）。

### 1.6 設定・保存（`ui/SettingsMenu.ts`、`save/SaveStore.ts`、`core/settingsApply.ts`）

- 行は `level` / `toggle` / `choice` の 3 種。`choice` は今 `cameraView` 専用（`nextCameraView`）→ 汎用の `nextChoice(list, v, dir)` に一般化して `weather` / `rearView` に使う。
- `Settings` に項目を足しても `SAVE_VERSION` は据え置き（`getSettings()` で enum を sanitize、未知フィールドは保持）。`applySettings()` は全項目を毎回適用する冪等設計 → `setWeather?` / `setRearView?` を足す。

### 1.7 音声（`src/audio/`）

- `AudioEngine`（バス: engine / sfx / ui → master → lowpass → compressor）、`LoopSounds`（ノイズ＋フィルタのループ: wind など、`noise('lowpass', …)` ヘルパ、`setTargetAtTime` で毎フレーム追従、リトライでフェードアウト）、`Sfx`（ワンショット、ボイス上限＋同種マージ）。すべてプロシージャルで音声ファイルなし。
- 雨音は `LoopSounds` に**ノイズループ 1 本**を足すだけで作れる。1 人称時はこもらせる（lowpass を下げる）。ワイパーの「キュッ／コトッ」は `Sfx` のワンショット。

### 1.8 その他の制約・拡張ポイント

- **路面マテリアルはすべて `MeshLambertMaterial`**（`TougeRoad` / `HighwayDeck` / `HighwayProps`、モジュール単位のシングルトン）。Lambert には `roughness` も鏡面もないので「roughness 調整で濡れ反射」は**そのままでは不可**。代わりに `material.color`（uniform）で暗くし、加算合成の光だまり（既存 `pools`・`HeadlightPool`）を強めて濡れた路面の照り返しに見せる（3.3）。Phong / Standard への差し替えは別プログラムになり、太陽しか映らないので効果も薄い → 採らない。
- 峠の反射材・灯具・路面標示は `MeshBasicMaterial`（`glow` / `lines` / `chevrons`、`toneMapped:false` もあり）、`pools` は加算合成。どれもフォグの影響を受けるので、霧で埋もれないよう**フォグ係数だけ弱める**改造を 1 回入れる（3.4、`fogResist`）。
- `SkylineTowers` は独自ヘイズ（`onBeforeCompile`、150〜1150 m）で、シーンのフォグ距離に従わない → 雨・霧では**非表示**にしないと「近くのビルは霧で消えたのに遠くの高層ビルが見える」破綻になる。
- `NightSky`（星・月・谷の夜景）は `fog:false` → 雨・霧では星・月を隠し、夜景は弱める／隠す。
- 一般車は同方向のみで自車より遅い。暴走族も「自車が追いつく」配置（SPEC 11.4）。**後ろから迫ってくるのは主にルーム対戦のライバルとゴースト**。一般車が後方に出るのは追い抜いた直後（離れていく）か並走時だけ。
- 位置情報の取り方: 一般車 `TrafficSim` の `s, d, vLong, active`、ゴースト `GhostSample.sU, x, z`、リモート `RemotePose.sU, d, visible`、自車 `tracker.sU / d`。すべて**トラック座標（s, d）で比較できる**。ヘアピンで「ワールド座標では真後ろだが道なりでは遠い」車を誤検出しないよう、レーダーはワールド距離ではなく **Δs / Δd** で判定する。
- 描画予算: SPEC 10.4 の全体目安は draw calls ≤ 250。本書では依頼の「スマホ 1 人称で ≤ 100」をより厳しい目標として扱い、追加分を明記する（実数は実装時に `?debug=1` で実測して 6.3 に記録）。
- `src/physics/` `src/gameplay/` は Three.js 非依存。レーダー判定（`gameplay/RearRadar.ts`）とワイパー周期・天候合成（`render/weather/*.ts` の純関数部分）は Three を import せず単体テストする。数値はすべて `src/config/` に置く。

---

## 2. 後方確認機能の詳細設計

### 2.1 方式比較

| | A: 接近レーダー（DOM） | B: 簡易ミラー（RT） | C: ハイブリッド（推奨） |
|---|---|---|---|
| 追加 DC | **0** | 表示 +1、後方パス 40〜70（景観間引き後）を **3 フレームに 1 回** → 平均 +15〜25、ピーク +70 | 既定 0、ミラー選択時のみ B |
| GPU | 0（DOM 数個、transform のみ） | RT 320×96（DPR 1 固定）＋表示クアッド。フィルは小さい | 同上 |
| CPU（スマホ） | 判定 O(車両数 ≤ 40)・DOM 書き込み ≤ 20 Hz | 後方パスのフレームだけ +2〜4 ms の山（ジャダーの原因） | 既定は A と同じ |
| 再コンパイル | なし | なし（新規 2 マテリアルは warmup でコンパイル） | なし |
| 読み取り速度 | 色・位置・矢印で一瞬で分かる。ゴースト/ライバルの区別が付く | 見慣れているが小さい画面では車が数ピクセル。夜・霧は真っ暗 | — |
| 実装量 | 小 | 中（カメラ・非表示切替・RT・フォールバック） | 中 |

→ **C を採用**: 既定はレーダー（全端末）、設定 `後方表示（1人称）: OFF / レーダー / ミラー`。ミラーは PC 向けの見た目オプションという位置付け。

### 2.2 対象エンティティと判定（`src/gameplay/RearRadar.ts`、純 TS）

入力（毎フレーム、アロケーションなしで配列を再利用）:

```ts
interface RadarSubject { kind: 'remote' | 'ghost' | 'topGhost' | 'traffic' | 'bosozoku'; id: number;
  sU: number; d: number; color?: string; }          // color: リモートはスロット色
interface RadarSelf { sU: number; d: number; }
interface RadarCourse { length: number; closed: boolean; }   // 周回コースは Δs を (−L/2, L/2] に折り返す
interface RadarBlip { id: number; kind: RadarSubject['kind']; side: -1 | 0 | 1;
  ds: number;   // 自車の後端基準、負 = 後ろ（m）
  dd: number;   // 横ずれ（m、+ = 右）
  closing: number; // 接近速度（m/s、+ = 近づく、平滑化済み）
  level: 'ghost' | 'info' | 'caution' | 'danger'; }
```

- 自車基準の **Δs = s_other − s_self**（周回コースは折り返し）、**Δd = d_other − d_self**。
- 対象範囲: `−REAR.RANGE (60 m) ≤ Δs ≤ REAR.ALONGSIDE_FRONT (+3 m)`。`Δs > −REAR.ALONGSIDE_BACK (−6 m)` かつ `|Δd| ≥ REAR.SIDE_MIN_D (1.2 m)` を「並走（死角）」とする。
- `side`: `|Δd| < SIDE_MIN_D` → 0（真後ろ）、それ以外は符号。
- `closing`: Δs の時間差分を時定数 `REAR.CLOSING_TAU (0.25 s)` で平滑化（id ごとに前回値を保持。初出フレームは 0）。
- レベル:
  - `danger`: 並走、または `Δs > −12 m` かつ `closing > 1 m/s`、または TTC（`−Δs / closing`）< 1.2 s
  - `caution`: `Δs > −30 m` かつ `closing > 2 m/s`、または TTC < 3 s
  - `info`: 上記以外で範囲内
  - **ゴースト（PB / 1 位）は常に `ghost`**（衝突しないので警告色にしない）。「ゴーストが後ろ＝PB より前にいる」ことが分かる情報として表示。`showGhost` / `topGhost` が OFF なら出さない。
  - **一般車・暴走族は `caution` 以上のときだけ表示**（追い抜いて離れていく車で HUD が騒がしくならないように）。
- ヒステリシス: レベルを下げるのは `REAR.LEVEL_HOLD (0.3 s)` 経過後（点滅・チラつき防止）。
- 出力は近い順に最大 `REAR.MAX_BLIPS (4)`。
- 例外: WRECKED・FINISH・リプレイ中・カウントダウン中は空。ルーム対戦の `outcome` が racing 以外（ゴール・クラッシュ・切断）のリモートは除外。

### 2.3 UI 配置と見た目（`src/ui/RearRadarHud.ts`、DOM）

**REAR パネル**（主表示）
- 位置: `.hud-tl` の直下（左上）。スマホ: `left: 18px + sal`、`top: 62px + sat`、**128×40 px**。PC: `top: 78px`、160×50 px。タイマー（中央上）・中央上の一時バナー群・VIEW ボタン（右上）・速度計（右）と重ならない。1 人称では空〜遠景の上で、前方の道路（水平線より下）を隠さない。
- 形: 上辺が狭い台形（ミラー風）、背景 `rgba(14,18,28,0.42)`（既存 HUD と同じ）、薄い車線ガイド 2 本、下辺中央に自車マーカー（▲ 白）。
- ブリップ: 縦位置 = Δs（下辺＝自車、上辺＝−60 m）、横位置 = Δd（±6 m → パネル半幅、台形に合わせ遠いほど中央に寄せる）、大きさ = 近いほど大（6→12 px）。
  - リモート: スロット色の塗り丸。ゴースト: シアン `#7fd6ff` の中抜き菱形（1 位ゴーストは金縁）。一般車: 灰の丸。暴走族: マゼンタ。
  - `caution`: ブリップに黄の輪、`danger`: 赤の輪＋パネル枠が赤く 4 Hz 点滅。
- 何もいないときはパネルを 35% の不透明度で薄く表示（場所を覚えてもらう）。`REAR.IDLE_HIDE_AFTER (3 s)` 何もなければ完全に隠す設定値も持つ（既定は薄表示）。

**エッジ警告**（周辺視用）
- `danger` / `caution` かつ `side ≠ 0` のとき、その側の画面端に幅 8 px・縦 46〜64% のグラデーションバー＋小さな `‹` / `›`。`caution` = 黄、`danger` = 赤で 4 Hz 点滅。`side = 0` の `danger` は左右両方を同時に点灯。
- 位置の根拠: 左は進捗バー（〜15%）とステアパッド（66%〜）の間、右は速度計（〜45%）とドリフトパッド（66%〜）の間。壁ピンゲージ（x=18 px）より外側なので重ならない。`pointer-events: none`。
- 1 人称の MT レベルアップパルス（画面四辺の inset グロー）とは色・形が別（細い縦バー＋矢印）で混同しない。

**表示条件**
- 既定は **1 人称表示中のみ**（チェイス視点は後方が見えるため不要）。設定 `rearView: 'off' | 'radar' | 'mirror'`、チェイスでも出すかは 7 章 Q5。
- `body.rear-on` クラスで切替。DOM 書き込みは `REAR.HUD_HZ (20 Hz)` に間引き、`transform` と `className` のキャッシュ比較のみ（レイアウト再計算なし）。

**描画負荷見積もり（レーダー）**: WebGL 0 DC / 0 パス。CPU は対象 ≤ 40 台の引き算と比較（< 0.05 ms）、DOM 要素 ≤ 8 個の transform 書き換えを 20 Hz。

### 2.4 簡易ミラー（オプション、`src/render/RearMirror.ts`）

- **配置**: REAR パネルと同じ左上スロット（DOM の空き枠 `.hud-rear-slot` の矩形を resize 時に読み、オーバーレイクアッドをその画素位置に合わせる）。スマホ 30vw × 30vw/3.3（667 幅で 200×60 px）。中央上は一時バナーが密集するため置かない。
- **RT**: `WebGLRenderTarget(MIRROR.W=320, MIRROR.H=96)`、DPR に関係なく固定、`samples: 0`、深度あり。RT への描画はトーンマップされない（three の仕様）→ 表示クアッド（`MeshBasicMaterial`、`toneMapped: true`）で画面に出すときにトーンマップ・sRGB 変換される。左右反転は UV の x 反転。枠と角丸はクアッドのシェーダーで描く（1 DC）。
- **カメラ**: 1 人称アイポイント＋(0, +0.06, −0.25) m から車体後方へ、vFOV 22°（水平約 70°）、near 0.5 m、far `MIRROR.FAR (160 m)`（フォグ far より短い場合はフォグ far）。
- **頻度**: `MIRROR.EVERY = 3`（60 fps で 20 Hz）、スマホは 3、PC は 2。後方パスは**メインパスの前**に行い、そのフレームのメイン描画とは独立（RT は前回の絵を保持）。
- **後方パスで隠すもの**（visible を一時的に false → 復帰）: 自車ボディ・内装、ヘッドライトプール、雨筋、景観の重いグループ（`CourseView.mirrorHide`: ビル・沿道プロップ・木・岩・遠景シルエット・星）。残すのは路面チャンク・壁・一般車・リモート・ゴースト・空ドーム。
- **影**: 後方パス中は `shadowMap.autoUpdate = false`（影マップを 2 回描かない）。
- **負荷見積もり**: 後方パス 40〜70 DC（路面/壁チャンク 4〜8、一般車インスタンス ~28 固定、リモート・ゴースト各 ≤ 6、空 1）× 1/3 → 平均 +15〜25 DC、表示 +1 DC。RT のフィルは 3 万画素で無視できる。
- **自動フォールバック**: ミラー有効中、直近 `MIRROR.WATCH_S (3 s)` の平均フレーム時間が `MIRROR.FALLBACK_MS (19 ms)` を超えたら、そのセッション中はレーダーに切替えて `ミラーを軽量表示（レーダー）に切替えました` をポップアップ（保存値はミラーのまま）。
- 霧・夜のミラーはほぼフォグ色になる → ミラー中もエッジ警告（2.3）は出す。

---

## 3. 天候バリエーションの詳細設計

### 3.1 構成（データの流れ）

```
Settings.weather ─┐
course.scenery.env ┴→ composeWeather(envName, weather)   // 純関数、メモ化（同じ組合せ → 同じ参照）
                        → { env: EnvPreset, look: WeatherLook }
                      Renderer.setEnvironment(env)           // 既存: 空・フォグ・光・影・露出
                      Renderer.setWeatherLook(look)          // 新規: fogResist uniform・路面色など共有 uniform
                      CourseView.setWeather(look)            // 星・月・夜景・遠景シルエットの表示/不透明度
                      WeatherFx.setWeather(look)             // 雨筋・水しぶき・フロントガラス
                      GameAudio.setWeather(look)             // 雨音
```

- `WeatherLook`（`src/render/weather/weatherEnv.ts` で定義、Three 非依存）:
  `rain: boolean`、`roadTint`（路面色の乗数 0..1）、`lightFogMul`（発光系のフォグ遠端倍率、1 = 従来どおり）、`markFogMul`（路面標示用）、`poolOpacityMul`、`headlightMul`、`headlightFarMul`、`stars`、`moon`、`townOpacity`、`towers`、`rainDensity`（0..1）。
- 適用タイミング: `setCourse()`（既存の `setEnvironment` 呼び出しの置き換え）、`applySettings()`（天候変更時、コース選択画面のデモ背景にも即反映）。走行中（READY / PLAYING）は天候を変えない（設定メニューは走行中も開けるが、天候行はポーズ中・走行中はグレーアウト）。
- **再コンパイルなしの保証**: 変えるのは uniform（色・強度・フォグ距離・`opacity`・自前 uniform）、`visible`、`shadowMap.autoUpdate` だけ。`material.fog` / `transparent` / `vertexColors` / ライト数 / フォグ種別は変えない。新規マテリアルは warmup 時にシーン内で可視にしてコンパイル済みにする。

### 3.2 パラメータ表（`src/config/weather.ts`）

CLEAR は既存の `ENVIRONMENTS.day / night` そのもの（上書きなし）。下表は上書き値。

| パラメータ | day・RAIN（曇天の雨） | day・FOG（白い霧） | night・RAIN（MOONRIDGE 雨） | night・FOG（MOONRIDGE 霧） |
|---|---|---|---|---|
| skyTop / skyHorizon | `#5d6b7a` / `#8e98a3` | `#b9c2cb` / `#c9d0d6` | `#05070c` / `#141a26` | `#0b0f17` / `#232a36` |
| skyGlow・glowStrength / glowPower | `#a9b2bb`・0.10 / 6 | `#e6eaee`・0.15 / 2 | `#2a3346`・0.15 / 10（月は雲の向こう） | `#4a5670`・0.30 / **2.5**（月明かりが霧に拡散） |
| fogNear / fogFar（clear 比） | 60 / 420（150 / 650） | **20 / 230** | 40 / 300（60 / 380） | **12 / 150** |
| hemiSky / hemiGround・強度 | `#aab4c0` / `#3a3f45`・1.25 | `#cfd6dd` / `#5b6066`・1.35 | 既定色・0.50 | `#6a7894` / `#0c0e14`・0.60 |
| sun 色・強度 | `#c8d0da`・0.9（2.9） | `#e8ecf0`・1.2 | `#9fb4ff`・0.25（0.45） | `#9fb4ff`・0.30 |
| shadowIntensity / shadowUpdate | **0 / false**（影パス停止） | 0.3 / true | 0 / false（既定と同じ） | 0 / false |
| exposure | 0.95（1.05） | 1.00 | 0.92（0.9） | 0.95 |
| headlights（疑似ヘッドライト） | false | false | true・`headlightMul 1.25`・`FarMul 1.15` | true・`headlightMul 1.15`・`FarMul 0.9` |
| roadTint（路面色乗数） | 0.62 | 0.92 | 0.55 | 0.95 |
| poolOpacityMul（ナトリウム灯の光だまり） | — | — | **1.6** | 1.3 |
| lightFogMul / markFogMul | 1.0 / 1.0 | **1.6** / 1.25 | 1.3 / 1.1 | **1.8** / 1.3 |
| 星 / 月 / 谷の夜景 | — | — | 隠す / 隠す / 0.5 | 隠す / 隠す / 隠す |
| 遠景シルエット（都市の高層ビル群） | 隠す | 隠す | — | — |
| rainDensity | 1.0 | 0 | 0.85 | 0 |

- MOONRIDGE の狙い: **雨**＝真っ暗な山道にヘッドライトの光だまりとナトリウム灯が濡れた路面で強く照り返し、雨筋がヘッドライトの中だけ白く光る。**霧**＝月明かりが霧全体を青灰色に光らせ（空の地平色を明るめ）、反射材・ガードレールのデリニエータ・テールランプだけが点々と浮かび上がって道筋を示す。
- 都市 3 コース: 雨は灰色の曇天＋暗い路面＋水しぶき、霧は白く霞んだ高架。いずれも影が薄い／ないので影パスを止めて軽くする（day・FOG は車の接地感のため 0.3 で残す）。

### 3.3 雨の演出

**R-1 雨筋（`src/render/fx/RainStreaks.ts`、1 DC）**
- `LineSegments`（`RAIN.COUNT` 本: PC 1600 / スマホ 800）。各本の属性 = 箱内の基準位置（0..1 × 3）と端点フラグ（0 = 上端 / 1 = 下端）。**CPU は毎フレーム uniform を書くだけ**（バッファ更新なし）。
- 頂点シェーダー: `p = uCam + mod(seed·uBox + vec3(wind.x, −uFall, wind.y)·uTime − uCam − uOffset, uBox) − uBox/2 + uOffset`（カメラ中心の箱 `RAIN.BOX = 40×22×40 m`、前方へ `RAIN.FORWARD = 8 m` ずらして視界を埋める）。上端 = 下端 −（雨の速度 − 車速）の単位ベクトル × `RAIN.LEN (0.6 m) + RAIN.LEN_PER_SPEED (0.012) × |v|`（走るほど斜めに長く流れる）。
- カメラから `RAIN.NEAR_CLIP (1.6 m)` 以内の雨は潰す（1 人称で車室内に雨が見えない）。
- 色 `#cfd8e3`（夜 `#9fb0c8`）、不透明度 0.35（夜 0.28）× `rainDensity`、通常合成・`depthWrite:false`・フォグはシェーダー内で同じ線形 smoothstep を計算（フォグ uniform を渡す）。
- 夜: 自車ヘッドライトの円錐内（`uHeadPos / uHeadDir`、前方 4〜34 m・半角 20°）の雨筋を `RAIN.HEADLIT (×2.2)` 明るくする → 「ライトに照らされる雨」。
- フィル: 1 px 幅の線のみで画面占有は僅か。スマホでも問題にならない。

**R-2 濡れた路面**
- 路面の共有マテリアル（`TougeRoad.road`、`HighwayDeck.road`、`HighwayProps` の roadMat）の `color` を `roadTint` 倍（uniform）。峠の `emissive`（夜の最低明るさ）はそのまま → 暗くなりすぎない。
- 夜: `pools`（ナトリウム灯の光だまり）の `opacity` × `poolOpacityMul`、`HeadlightPool` の `material.color` をスカラー倍（`headlightMul`、頂点色に乗算される uniform）＋前方長 `FAR × headlightFarMul`。濡れた路面の照り返しに見える。
- （P2・任意）**テールランプの路面反射**: 一般車・リモートのテール直下に縦長の赤い加算グロー板を `InstancedMesh` 1 本で（+1 DC、夜雨のみ既定 ON、スマホは OFF）。

**R-3 タイヤの水しぶき（`FxLayer`）**
- 既存 `Smoke` を別設定 `RAIN_SPRAY` でもう 1 本（+1 DC、Points）: `POOL 120, RATE 30, COLOR '#dfe6ee', OPACITY 0.22, LIFE 0.45, SIZE 0.4→1.8, RISE 0.3, CAR_VEL 0.35, JITTER 1.2`。速度 > `RAIN.SPRAY_FROM (10 m/s)` で後輪から常時、ドリフト中は ×1.5。空中では止める。自車のみ（一般車・リモートは出さない）。

**R-4 1 人称のフロントガラス水滴＋ワイパー（`src/render/fx/Windshield.ts`、1 DC、1 人称かつ雨のときのみ可視）**
- `cockpitInterior` が持つフロントガラス内側の四隅（`glassCorners`、style ごと）に沿うクアッドを `cockpit` グループに追加。内側へ 0.01 m オフセット、`depthWrite:false`、`fog:false`。
- 水滴テクスチャ: 起動時に 1 回だけ `CanvasTexture`（256×256）を生成（`textures.ts`）。R = 水滴の形とハイライト、G = 出現位相（0..1 乱数）、B = 大きさ。約 70 粒。
- シェーダー: 各ピクセルの「ワイパーが最後に通ってからの時間」`age(θ)` を周期関数から解析的に求め、`age > phase × RAIN.REGROW (1.4 s)` の粒だけ表示（拭かれた場所から順にまた付く）。走行速度に応じて粒を上方向に流す（`uv.y += speed × k`、速いほど筋状）。ワイパーのブレードは同じシェーダーで暗い太線として描く（別メッシュ不要）。
- ワイパー: 中央下支点 1 本、角度 0→100°→0、`WIPER.PERIOD 1.6 s`（往 0.5 s・復 0.5 s・停止 0.6 s）。周期と `age(θ)` の計算は `src/render/weather/wiper.ts` に純 TS で実装してテストし、GLSL は同じ式を移植する。
- 視界: 水滴の不透明度は最大 0.55、屈折は描かない（ハイライト＋わずかな暗化のみ）→ 前方の視認性を損なわない。ブレード通過時の遮蔽は 0.1 s 未満。
- 夜: 水滴のハイライトはヘッドライトがない分弱める（`RAIN.DROP_NIGHT 0.6`）。
- チェイス視点では出さない（画面全体に水滴を載せる案は採らない）。

**R-5 雨音（`LoopSounds` に 1 ループ、`Sfx` に 1 SE）**
- 雨音: ホワイトノイズ → bandpass（中心 2.2 kHz、Q 0.6）→ gain `RAIN_GAIN 0.05`（× `rainDensity`）。速度で少しだけ上げる（風切りと混ざる）。1 人称時は「屋根を叩く音」に寄せて lowpass 1.6 kHz・gain ×1.3。
- ワイパー SE: 1 人称で往復の折返しごとに短いゴム擦れ（ノイズ 60 ms、bandpass 900 Hz、gain 0.04）。合計ボイス数は既存リミッター内。
- 霧は音の追加なし（必要なら風切りを 0.8 倍にして静けさを出す）。

### 3.4 霧の演出と「走れる」視認距離

**F-1 フォグと空**
- 3.2 の near / far を線形フォグにそのまま入れる。空ドームの地平色＝フォグ色にするので、遠景は継ぎ目なく霧に溶ける。グロー（太陽・月）は広く弱く（glowPower を下げる）。
- フォグカリング: 既存どおり `fogFar` で非表示判定。ただし発光系は 3.4 F-2 で遠くまで見えるので、判定距離は `cullFar = fogFar × max(lightFogMul, markFogMul)` にする（Renderer に `cullFar` ゲッターを追加）。それでも clear より短い（例: 夜霧 150×1.8 = 270 m < 380 m）ので**霧は clear より軽い**。

**F-2 発光系だけ霧を弱める（`src/render/weather/fogResist.ts`）**
- 対象マテリアルに `onBeforeCompile` を**生成時に 1 回だけ**付け、`#include <fog_fragment>` を
  `mix(color, fogColor, smoothstep(fogNear, fogNear + (fogFar − fogNear) × uLightFogMul, vFogDepth))` に置き換える。`uLightFogMul` は**全マテリアル共有の uniform オブジェクト**（値を書けば全体に効く、再コンパイルなし）。`customProgramCacheKey` を付ける。値 1.0 で従来と同一の絵（CLEAR は見た目不変）。
- 対象: 自車・一般車・リモート・ゴーストのテールランプ／ヘッドランプ、峠の `glow`（反射材・灯具）・`chevrons`（カーブ矢印板）・`pools`、路面標示 `lines`（こちらは `uMarkFogMul`）。都市の標示（Lambert）も同様。
- 起動時のプログラム数は変わる（対象マテリアル分）が、warmup でまとめてコンパイルされ、以後の天候切替では一切再コンパイルしない。

**F-3 視認距離の受け入れ基準（three の線形フォグ = smoothstep）**

| 条件 | 路面・車体（通常フォグ） | テールランプ・反射材（fogResist） | 根拠 |
|---|---|---|---|
| MOONRIDGE 夜霧（12 / 150、×1.8） | 50 m で 0.19、80 m で 0.49、100 m で 0.70 | 100 m で **0.29**、150 m で 0.58 | 峠の走行速度 30〜40 m/s で 2.5 s 先（≈ 100 m）の灯りがはっきり、路面は 2 s 先（≈ 80 m）まで読める。ヘアピン手前の矢印板が 80 m 手前で見える。 |
| 都市 昼霧（20 / 230、×1.6） | 100 m で 0.32、150 m で 0.68 | 150 m で **0.33**、200 m で 0.55 | 高架の最高速 75 m/s で 2 s 先（≈ 150 m）の一般車テールが見える。ギャップジャンプの GAP 予告（50 m 前の HUD 表示）と速度計の推奨速度は従来どおり。 |
| 雨（昼 60 / 420、夜 40 / 300） | 150 m で 0.16 / 0.39 | — | 雨は視界を大きく削らない（雰囲気優先）。 |

- 値は「フォグ係数（0 = くっきり、1 = 完全に霧色）」。実装後に `?debug=1` の静止画で各コースのヘアピン・ジャンプ・合流地点を確認し、基準を割ったら fogFar を伸ばす（near は据え置き）。
- 既存の補助（ギャップ予告、壁ピンゲージ、WRONG WAY）はそのまま効く。霧で増やす HUD 補助はなし。

**F-4 夜霧の追加演出（P2・任意）**
- ヘッドライトの光芒: 自車前方に細長い円錐の加算メッシュ（fogResist、不透明度 0.08、1 DC）を夜霧のみ表示。霧の中で光の筋が見える。スマホは OFF。

### 3.5 全 4 コースでの破綻チェック

| コース | 注意点 | 対応 |
|---|---|---|
| BAYSIDE（昼・海沿い） | 海（Phong）の照り返しが曇天・霧で不自然に明るい | 半球光・太陽が落ちるので自然に沈む。必要なら `shininess` を雨で下げる（uniform） |
| MIDTOWN（昼・ビル街） | 雨・霧で遠景シルエットだけ浮く | 遠景シルエットを隠す（−6 DC） |
| SKYLINE（昼・二層高架） | 下層デッキは霧で暗くなりすぎる | 半球光を上げている（1.25〜1.35）。下層の天井が雨筋を遮らない点は許容（雨箱は深度テストあり、下層では上層デッキの深度に隠れる） |
| MOONRIDGE（夜・峠） | 夜霧で道が見えない、星・月が霧を貫通 | F-2・F-3、星・月を隠す。谷の夜景は雨で半減、霧で非表示 |
| 共通 | イントロカメラ・リザルトのシェア画像 | シェア画像は現在の画面を使うので天候込みで撮れる（意図どおり）。イントロは雨筋がカメラ追従なので破綻なし |

### 3.6 UI 導線

**コース選択画面**
- モードタブの下に天候タブを 1 行: `☀ CLEAR` / `🌧 RAIN` / `🌫 FOG`（既存のタブと同じボタン部品、選択中を `sel`）。キー `[T]` で巡回、タップで選択。説明行に `T で天候` を追加。
- 選んだ瞬間に背景のデモ走行へ反映（その場でプレビュー）。
- カード右上に小さく天候アイコン（全カード共通の現在値）。
- 高さ ≤ 500 px: タブの高さ・フォントを縮め（モードタブと同じ規則）、カード列が下の操作ボタンと重ならないこと（667×375・844×390 で確認）。

**設定メニュー**
- `天候: 晴れ / 雨 / 霧`（choice 行）。走行中・ポーズ中は変更不可（グレー表示、「コース選択で変更できます」）。
- `後方表示（1人称）: OFF / レーダー / ミラー`（choice 行）。ミラーのラベルは `ミラー（重い）`。

**URL / デバッグ**
- `?weather=clear|rain|fog`（起動時に上書き、保存しない）、`?rear=off|radar|mirror`。
- DebugPanel: 天候切替、fogNear / fogFar / lightFogMul / rainDensity のスライダー（調整用）。

### 3.7 セーブ保存

- `Settings.weather: 'clear' | 'rain' | 'fog'`（既定 `'clear'`）、`Settings.rearView: 'off' | 'radar' | 'mirror'`（既定 `'radar'`）。`WEATHERS` / `REAR_VIEWS` 定数配列で enum を sanitize（不正値 → 既定）。`SettingsPatch` と `applySettings` に追加。**`SAVE_VERSION` は据え置き**。
- 記録（PB・スプリット・セクター・メダル・プレイ回数）とゴーストは**天候で分けない**（物理不変のため）。

### 3.8 物理・記録・オンライン・マルチプレイの扱い

| 項目 | 基本案（推奨） | オプション案（採らない理由） |
|---|---|---|
| 物理 | **変えない**（グリップ・最高速・一般車スケジュール・暴走族抽選すべて同一。`determinism.test.ts` の結果も天候で不変） | 雨でグリップ −10% など: 記録・ゴースト・ランキングを天候別に分ける必要があり（`boardKey` 追加、ルール・設定生成スクリプト・保存構造の変更）、v1.7 の範囲を大きく超える |
| ローカル記録・ゴースト | 天候共通 | 天候別: 保存構造の変更が必要 |
| ランキング送信 | 変更なし（天候フィールドを送らない。`database.rules.json` は `$other` を拒否しているため、送るならルール変更が要る） | 天候タグを付けて表示: ルール・`validate.ts`・RankingPanel の変更 |
| 1 位ゴースト | 天候に関係なく再生 | — |
| ルーム対戦 | **各自のローカル設定で描画**（同期しない。`MP_PROTOCOL`・ルームのルールは変更なし）。ロビーに「天候は各自の設定で表示されます」の注記 | ホストが `meta.weather` を指定して同期: `MP_PROTOCOL` 更新・ルール変更・ロビー UI 追加。見た目だけなので v1.7 では不要 |
| リザルト・シェア | 画面上の天候アイコンのみ（任意） | — |

### 3.9 描画負荷見積もり（天候）

| 天候 | 追加 | 削減 | 差し引き（目安） |
|---|---|---|---|
| RAIN（昼） | 雨筋 +1、水しぶき +1、1 人称でフロントガラス +1、（任意）路面反射 +1 | **影パス停止（影を落とすメッシュ分の DC と影マップ 2048² の描画がまるごと無くなる）**、遠景シルエット −6 | **マイナス**（スマホで最も効く） |
| RAIN（夜・MOONRIDGE） | 同上 | 星・月 −2〜3（影は元から停止） | +0〜+1 |
| FOG | 0（任意の光芒 +1） | フォグカリング増、遠景シルエット −6 / 星・月・夜景 −3 | マイナス |

- 新規シェーダー: 雨筋・フロントガラス・（ミラー表示）の 3 本と fogResist 版の発光マテリアル。すべて warmup でコンパイル。**走行中・天候切替時の再コンパイル 0** を `renderer.info.programs.length` が切替前後で変わらないことで確認する（6 章）。
- 頂点数: 雨筋 3,200（スマホ 1,600）頂点、フロントガラス 4 頂点。

---

## 4. 変更・新規作成ファイル一覧

### 新規

| ファイル | 内容 | Three 依存 |
|---|---|---|
| `src/config/weather.ts` | `WEATHERS`、3.2 の上書き表、`RAIN` / `RAIN_SPRAY` / `WIPER` / 雨音パラメータ | なし |
| `src/config/rearView.ts` | `REAR`（範囲・閾値・ヒステリシス・HUD 更新頻度）、`MIRROR`（RT サイズ・頻度・FOV・フォールバック） | なし |
| `src/render/weather/weatherEnv.ts` | `composeWeather(envName, weather)` → `{ env, look }`（メモ化、純関数） | なし |
| `src/render/weather/wiper.ts` | ワイパー角 `wiperAngle(t)`、最終通過からの経過 `wipeAge(theta, t)`（GLSL の参照実装） | なし |
| `src/render/weather/fogResist.ts` | `fogResist(material, kind)`、共有 uniform `LIGHT_FOG_MUL` / `MARK_FOG_MUL` | あり |
| `src/render/weather/WeatherFx.ts` | 雨筋・水しぶき・フロントガラスの所有、`setWeather(look)` / `update(frame)` | あり |
| `src/render/fx/RainStreaks.ts` | 雨筋（3.3 R-1） | あり |
| `src/render/fx/Windshield.ts` | 水滴＋ワイパー（3.3 R-4） | あり |
| `src/render/RearMirror.ts` | 簡易ミラー（2.4） | あり |
| `src/gameplay/RearRadar.ts` | 後方判定（2.2、純 TS） | なし |
| `src/ui/RearRadarHud.ts` | REAR パネル・エッジ警告（2.3） | なし（DOM） |
| `tests/weatherEnv.test.ts` / `tests/rearRadar.test.ts` / `tests/wiper.test.ts` | 6.1 | — |

### 変更

| ファイル | 変更点 |
|---|---|
| `src/render/Renderer.ts` | `setWeatherLook(look)`（共有 uniform）、`cullFar` ゲッター、ミラー後方パスのフック（メインパス前） |
| `src/config/environment.ts` | `EnvName` 一覧の export（合成側で使う）。値は変更なし |
| `src/core/Game.ts` | 天候の保持と適用（`setCourse` / `applySettings`）、`WeatherFx` / `RearRadar` / `RearMirror` の更新、`?weather=` `?rear=` |
| `src/core/settingsApply.ts` | `setWeather?` / `setRearView?` |
| `src/save/SaveStore.ts` | `Settings.weather` / `rearView`、`WEATHERS` / `REAR_VIEWS`、sanitize |
| `src/ui/SettingsMenu.ts` | choice 行の汎用化（`nextChoice`）、天候・後方表示の 2 行、走行中の天候行無効化 |
| `src/ui/CourseSelect.ts` / `src/states/CourseSelectState.ts` | 天候タブ、`[T]`、カードの天候アイコン |
| `src/ui/Hud.ts` | `.hud-rear-slot`（REAR パネル / ミラーの枠）を `hud-tl` 直下に用意 |
| `src/ui/styles.css` | REAR パネル・エッジ警告・天候タブ、≤ 500 px の縮小規則 |
| `src/render/CourseBuilder.ts` | `CourseView.setWeather(look)`、`mirrorHide` リスト |
| `src/render/builders/TougeRoad.ts` / `HighwayDeck.ts` / `HighwayProps.ts` | 路面マテリアルへの参照公開（色乗数）、発光系・標示に `fogResist` |
| `src/render/builders/NightSky.ts` | 星・月・夜景の表示/不透明度切替 |
| `src/render/builders/SkylineTowers.ts` | 遠景シルエットの表示切替（グループ参照を CourseView へ） |
| `src/render/TrafficView.ts` / `RemoteCarView.ts` / `GhostView.ts` / `car/proceduralCar.ts` | ランプ系マテリアルに `fogResist` |
| `src/render/fx/HeadlightPool.ts` | 強度乗数（`material.color` スカラー）・前方長乗数 |
| `src/render/fx/FxLayer.ts` | 水しぶき `Smoke(RAIN_SPRAY)` |
| `src/render/CockpitView.ts` / `car/cockpitInterior.ts` | フロントガラス四隅 `glassCorners` の公開、`Windshield` の取付 |
| `src/render/textures.ts` | 水滴テクスチャ生成 |
| `src/audio/LoopSounds.ts` / `Sfx.ts` / `GameAudio.ts` / `src/config/audio.ts` | 雨音ループ、ワイパー SE、`setWeather` |
| `src/debug/DebugPanel.ts` | 天候・フォグ調整 |
| `docs/SPEC.md` / `docs/TASKS.md` | 本書への参照と実装タスク追加 |
| 既存テスト | `settings.test.ts`、`saveStore.test.ts`、`menus.test.ts`、`audio.test.ts`、`cockpitInterior.test.ts`、`fogCull.test.ts` を更新 |

オンライン関連（`src/online/**`、`database.rules.json`、`scripts/gen-online-config.mjs`）は**変更なし**（推奨案の場合）。

---

## 5. 実装順（目安）

1. **天候コア**: `weather.ts` / `weatherEnv.ts` / `fogResist.ts`、Renderer・CourseView・路面色・星/シルエット切替、保存・設定・コース選択タブ。→ 霧はここで完成。
2. **雨**: 雨筋、水しぶき、雨音、夜の光だまり強化。
3. **1 人称の雨**: フロントガラス水滴＋ワイパー＋ワイパー SE。
4. **後方レーダー**: `RearRadar` ＋ HUD。
5. **簡易ミラー**（オプション）＋自動フォールバック。
6. P2（任意）: 路面のテール反射、夜霧の光芒。

---

## 6. テスト計画

### 6.1 単体（Vitest、WebGL なし）

- **weatherEnv**: clear は既存プリセットと同一参照；全 6 組合せでメモ化（2 回呼んで同じ参照）；全組合せで fogNear < fogFar、`shadowUpdate=false ⇒ shadowIntensity=0`；3.4 F-3 の受け入れ基準（smoothstep で 夜霧 100 m の路面 ≤ 0.75 / 灯り ≤ 0.35、昼霧 150 m の灯り ≤ 0.4）を式で検証；`cullFar ≤` clear の fogFar。
- **rearRadar**: 真後ろ / 左後方 / 右並走の side・level；周回コースの折返し（s=5 と s=L−10 → Δs=−15）；ヘアピンでワールド距離が近くても Δs が遠ければ出ない；ゴーストは常に `ghost`、`showGhost` OFF で出ない；一般車は離れていく限り出ない・並走で `danger`；接近速度の平滑化と TTC；レベル降格のヒステリシス 0.3 s；最大 4 件・近い順；WRECKED / カウントダウン中は空；アロケーションなし（同じ配列を返す）。
- **wiper**: 角度が周期内で 0→100→0→停止；`wipeAge(θ, t)` がブレード通過直後 0 で単調増加；全角度で周期内に必ず 1 回以上 0 になる。
- **settings / saveStore**: `weather` / `rearView` の既定値・不正値の sanitize・保存往復・`SAVE_VERSION` 不変；`applySettings` が `setWeather` / `setRearView` を呼ぶ。
- **menus**: 設定の天候行・後方表示行の巡回、走行中は天候行が変わらない；コース選択の `[T]` 巡回。
- **audio**: 雨ループの gain が `rainDensity=0` で 0、1 人称で lowpass が下がる；ワイパー SE が折返しごとに 1 回。
- **cockpitInterior**: 3 style で `glassCorners` がガラス面の内側・アイポイント前方。
- **fogCull**: `cullFar` を渡した判定。
- **determinism / e2e**: 既存の e2e（4 コース）と決定論テストを `weather` を変えて回し、**タイム・一般車配置が完全一致**（物理不変の確認）。

### 6.2 描画の自動確認（WebGL 不要な範囲）

- `composeWeather` の全組合せを `Renderer.setEnvironment` に通しても、設定されるプロパティが「色・数値・`autoUpdate`」に限られること（フォグ種別・ライト数が変わらない）をモックで確認。

### 6.3 手動確認（`npm run dev`）

- `?debug=1` の draw calls / FPS / `programs` 数を 4 コース × 3 天候 × 2 視点で記録し本書に追記。**天候切替・視点切替の前後で programs 数が不変**。
- スマホ実機（667×375 / 844×390 / 932×430 の横画面）: 1 人称＋雨＋レーダーで 60 fps 付近を維持（目標 DC ≤ 100）、ミラー ON で自動フォールバックが働くか。
- レイアウト: REAR パネル・エッジ警告がタイマー・VIEW ボタン・速度計・ゴースト差・MP 順位表・壁ピンゲージ・一時バナーと重ならない。
- 視認性: MOONRIDGE 夜霧でヘアピン手前の矢印板・反射材が見え、ボットではなく手動で完走できる。都市昼霧で高速走行中に一般車のテールが 2 s 前に見える。
- ルーム対戦（`?mock` のボット）: レーダーにスロット色で出る、ゴール・切断した相手が消える。
- `?city=0`・`?traffic=0` との組合せで破綻しない。

---

## 7. 決定事項（**Q1〜Q5 すべて A で確定**、2026-12-15）

| Q | 決定 |
|---|---|
| Q1 後方確認の方式 | **A: ハイブリッド**（既定レーダー、設定でミラー、重いときは自動でレーダーへ） |
| Q2 天候の物理影響 | **A: 見た目・音のみ**（物理・タイム・ランキング・Firebase ルールは不変） |
| Q3 天候の選び方 | **A: コース選択の天候タブ（`T`）＋設定メニュー**、全コース共通で保存 |
| Q4 ルーム対戦の天候 | **A: 各自のローカル設定**（同期なし・プロトコル変更なし） |
| Q5 レーダー／ミラーの視点 | **A: 1 人称のときだけ** |

以下は検討時の選択肢（記録として残す）。

**Q1. 後方確認の方式**
- **A（推奨）: ハイブリッド** — 既定は接近レーダー（負荷 0）、設定でミラーを選べる（重いときは自動でレーダーへ）。
- B: レーダーのみ（ミラーを作らない。実装量が最小）。
- C: ミラーのみ（見た目は自然だが、スマホでフレームの山が出る・夜霧ではほぼ見えない）。

**Q2. 天候の物理への影響**
- **A（推奨）: 見た目・音だけ**。物理・記録・ゴースト・ランキングは天候共通。
- B: 雨でグリップ低下などを入れ、記録・ゴースト・ランキングを天候別に分ける（保存構造・ランキングのボード・ルールの変更が必要）。
- C: 見た目だけだが、ランキングに天候タグを表示する（ルール変更が必要）。

**Q3. 天候の選び方と保存**
- **A（推奨）: コース選択画面の天候タブ（`[T]`）＋設定メニュー**。全コース共通で最後の選択を保存。デモ背景で即プレビュー。
- B: コースごとに天候を保存（MOONRIDGE だけ霧、など）。
- C: 設定メニューのみ（コース選択画面は変えない）。

**Q4. ルーム対戦での天候**
- **A（推奨）: 各自のローカル設定で表示**（同期しない。通信・ルール・プロトコル変更なし）。
- B: ホストが選んだ天候を全員に同期（`MP_PROTOCOL` 更新、ルームのルール・ロビー UI の変更）。

**Q5. 後方レーダーを出す視点**
- **A（推奨）: 1 人称のときだけ**（チェイスでは後方が見えるので出さない）。
- B: 両視点で出す（設定は共通）。
- C: 視点ごとに ON / OFF を設定できる（設定項目が 1 つ増える）。

---

## 8. 実装メモ（v1.7、設計からの差分）

- **ファイル**: 4 章の新規ファイルに加え、ミラーの自動フォールバック判定を `src/render/mirrorFallback.ts`（純 TS）に分離。fogResist の共有 uniform と「路面色・光だまり」の登録は `src/render/weather/fogResist.ts` に同居。`WeatherFx` は作らず、雨筋は `Game`、水しぶきは `FxLayer`、水滴は `CockpitView` がそれぞれ所有。
- **ワイパー**: 支点はガラス面上の (−0.35, −0.06) m（運転席の左寄り、ガラス下端の少し下）、静止角 5°（運転席側＝右向き）から 100° 掃く。運転席前は拭かれ、助手席側の上端は拭き残る。数値は `WIPER`（config/weather.ts）。
- **フロントガラスの水滴テクスチャ**は初回表示時（warmup の強制表示）に生成（node テストでは canvas を作らない）。
- **ルーム対戦のレーダー**: `MpRace.forEachRacing?()`（MpSession に読み取り専用で追加。送受信・ルールは変更なし）。ロビーに「天候は各自の設定で表示されます」を表示。
- **設定メニュー**: 天候行は READY / PLAYING / PAUSED 中はロック（「コース選択で変更できます」）。
- **デバッグ表示**（`?debug=1`）: 天候・fog near/far・cullFar・後方表示（フォールバック状態）・ブリップ数・`programs` 数を 1 行追加。
- **未実装（任意・P2）**: DebugPanel の天候スライダー、路面のテールランプ反射（R-2 P2）、夜霧の光芒（F-4）、6.3 の実測値の記録。
