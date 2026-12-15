# 追加仕様: 壁接触時のドリフトゲージ減少 ／ 車両スキン（SPEC v1.5 案）

> 版: v1.0（2026-12-15） / 状態: **確定・実装済み**（確定内容は末尾「6. 確定事項」。旧「実装前の確認事項」は全て回答済み）
> 本書は docs/SPEC.md（v1.3/1.4）への追補。確定後、該当節（2.9・3.4・3.6・5.6・9.x・15・16）へ反映する。
> 数値はすべて初期値。`src/config/` に置き、`?debug=1` の lil-gui から調整できること（CLAUDE.md）。

---

## 1. 現状の整理（コード調査結果）

| 項目 | 現在の実装 | 場所 |
|---|---|---|
| 壁応答 | 押し戻し → 法線反射（`WALL_RESTITUTION` 0.3）→ 接線の擦り減速 → 向きを壁へ寄せる → `yawRate *= 1−sev` | `src/physics/WallCollision.ts: respond()` |
| 強さ | `sev = clamp01(vn / WALL_FULL_IMPACT)`（`vn` = 外向き法線速度、`WALL_FULL_IMPACT` = 12 m/s）。角度と速度は `vn` に一本化されている | 同上 |
| ドリフト解除 | `sev ≥ WALL_DRIFT_CANCEL_SEV (0.5)` で `endDrift(s, 'cancel')`。軽い擦り（sev < 0.5）は継続し、`scraping` 中はチャージ速度 ×`CHARGE_SCRAPE_MULT` (0.5) | 同上 / `config/tuning.ts` |
| ゲージ | `MiniTurbo.charge`（0〜`LV3_THRESHOLD` 3.4）。Lv1/2/3 = 1.0 / 2.1 / 3.4。`level` は上がる方向のみ更新（`levelUp` イベント） | `src/gameplay/MiniTurbo.ts` / `config/boost.ts` |
| cancel 時 | `driftEnd === 'cancel'` → `charge = 0, level = 0`, `cancelled = true` → `driftEnd(cancel)` イベント →「ぷしゅ」SE・小煙 | `MiniTurbo.update` / `Game.ts:852` / `audio/Sfx.ts` |
| 処理順 | 3 `stepCar` → 6 `collideWalls`（ここで cancel）→ 9 一般車接触（`TRAFFIC_DRIFT_CANCEL_SEV` 0.35 で cancel）→ 12 `miniTurbo.update` | `src/gameplay/RaceSim.ts: step()` |
| 突破 | `impact ≥ 30 m/s かつ speed ≥ 48 m/s` → コースアウト（`leaveCourse` 内で cancel + `miniTurbo.reset()`） | 同上 |

目安: 50 m/s で 10° 擦ると sev ≈ 0.72（＝現状は即 cancel）。50 m/s・6.9° 以上の進入角で sev ≥ 0.5 になり、**「ちょっと強めに当てただけでチャージ全損」** になっているのが現状の不満点。

---

## 2. 壁接触時のドリフト仕様変更

### 2.1 方針
- 壁接触では **ドリフトを終了させない**（`WallCollision` から `endDrift` を外す）。代わりに **ミニターボ・チャージを sev に応じて減らす（ドレイン）**。
- 減少処理はゲージを持つ `gameplay/MiniTurbo.ts` 側で行う。`physics/` は「どれだけ強く当たったか（`WallHit.sev`）」を返すだけにし、責務と決定論（固定ステップ・入力のみ依存）を保つ。
- **一般車との接触（`TRAFFIC_DRIFT_CANCEL_SEV`）・速度低下（`DRIFT_EXIT_SPEED`）・クラッシュ・コースアウト・突破は従来どおり cancel**（今回の範囲外。一般車も同様にしたい場合は別途）。

### 2.2 ドレイン量（推奨: sev 比例の固定量）
```
接触ステップ（drifting 中・地上・sev ≥ WALL_DRAIN_MIN_SEV）:
  want   = WALL_DRAIN_BASE + WALL_DRAIN_PER_SEV · sev          // 今回の接触で減らしたい量（チャージ単位）
  amount = max(0, want − drainedInWindow)                        // クールダウン窓内は「差分だけ」
  charge = max(0, charge − amount);  level を charge から再計算（下がりうる）
  drainedInWindow = max(drainedInWindow, want);  window = WALL_DRAIN_COOLDOWN
毎ステップ: window −= dt;  window ≤ 0 なら drainedInWindow = 0
```

| パラメータ（`config/boost.ts` の `MINI_TURBO` に追加） | 初期値 | 意味 |
|---|---|---|
| `WALL_DRAIN_MIN_SEV` | 0.15 | これ未満の「キス」は減らない（擦りは既存の ×0.5 のみ） |
| `WALL_DRAIN_BASE` | 0.30 | 最低減少量 |
| `WALL_DRAIN_PER_SEV` | 0.90 | sev 1 で +0.9 |
| `WALL_DRAIN_MAX` | 1.20 | 1 回の上限（sev 1 で到達 ≒ 1 段階強） |
| `WALL_DRAIN_COOLDOWN` | 0.40 s | 窓内の多段ヒットは最大値分のみ。減少を伴うヒットのたびに窓を張り直す（擦り続けても最大ヒット分だけ） |

- 実装: `want = min(WALL_DRAIN_MAX, BASE + PER_SEV·sev)`。

| 当たり方（50 m/s） | sev | 減少量 | Lv3 満タン(3.4) から |
|---|---|---|---|
| 3° で接触 | ≈ 0.22 | 0.50 | 2.90（Lv2 のまま） |
| 7° | ≈ 0.51 | 0.76 | 2.64（Lv2） |
| 10° | ≈ 0.72 | 0.95 | 2.45（Lv2） |
| 15° 以上 | 1.0 | 1.20 | 2.20（Lv2 ぎりぎり） |

- 1 回のフルヒットで **最大 1 段階ちょっと** 失う。同じ窓内の多段ヒット（押し戻し後の再接触・両側の連続接触）は **最大値の分しか減らない**ので一瞬で空にはならない。窓が切れた後の 2 発目・3 発目は普通に減る（Lv3 → 3 発でほぼ 0）。
- **角度・強さの違い**: すでに `sev`（= 法線速度）に角度×速度が入っているので、追加の角度項は設けない。端部の壁（sprint の始終端）も同じ式。
- **空中**: 現状どおりチャージは停止。空中の接触（高欄あり区間）は減らさない（着地後の接触から適用）。
- **継続擦り（scraping）**: 追加ドレインなし。既存の「チャージ速度 ×0.5」を維持（「壁を擦りながら溜める」戦法はこれで十分弱い）。
- ドリフトの物理は変えない。反射・向き寄せ・`yawRate` 減衰で姿勢は乱れるが、次ステップの 3.4「維持」は速度ベクトルの向き φ から再計算するため破綻しない（既存の軽い擦り継続と同じ経路）。速度が `DRIFT_EXIT_SPEED`(11 m/s) を割れば従来どおり cancel。

### 2.3 ゲージ 0 のときの挙動（確定: ドリフト継続）
- 0 になってもドリフトは継続し、0 から溜め直せる。0 のまま離すと何も発動しない（既存仕様: level 0 の release は不発）。

### 2.4 演出・イベント
- **実装済み**: `MiniTurbo` に `drained: number`（このステップの減少量）と `levelDown: boolean`（段階が下がった）を追加。HUD のゲージは charge をそのまま表示するので減少・段階ダウンは即座に見える。
- **未実装（後続の演出タスク）**: `driftDrain` イベント、HUD の赤フラッシュ、専用 SE。必要になったら `MiniTurbo.drained` / `levelDown` を `Game` から emit して追加する。
- 火花（`ContactSparks`）・シェイクは従来の壁 contact のまま。
- ゴースト: `GHOST_FLAG` の MT 段階は記録時点の level なので、下がる表示もそのまま再生される（形式変更なし）。

### 2.5 実装の要点
- `WallCollision.respond()` の cancel は `config/tuning.ts` の `WALL_DRIFT_CANCEL_ENABLED`（boolean、既定 `false`）が true のときだけ。lil-gui「耐久・コースアウト › WALL_DRIFT」で旧挙動と比較可能。`sev` の計算・反射・擦り減速は不変。
- `MiniTurbo.update(car, dt, scraping, airborne, wallSev)` に引数追加（RaceSim 手順 12 で `this.wallHit.sev` を渡す。`wallHit` は手順 6 の値をそのまま保持している）。ドリフト終了（release / cancel）・reset でクールダウン窓もクリア。
- **同一ステップで release と接触が重なった場合**: release 判定（手順 3）が先なので発動は従来どおり。発動前に減らすことはしない（release 済みの drifting=false では drain しない）。

### 2.6 性能バランス・ランキングへの影響
- **有利になる方向の変更のみ**（cancel=全損 → 部分損失）。上級者はほぼ壁に当てないため PB 上位への影響は小さく、中級者（当てながら攻める層）のタイムが縮む。e2e のボット（`tests/e2e.*`）は壁接触 ≤1 回程度なので影響は 0〜数百 ms の見込み。
- 「わざと壁に寄せて曲がる」ライン取りが少し得になる。抑止は (1) 壁応答の減速（`WALL_FRICTION`、50 m/s・10° で −16%）がそのまま残る、(2) ドレイン、(3) 擦り中のチャージ ×0.5 の三重で十分と判断。プレイテストで強ければ `WALL_DRAIN_BASE` を上げる。
- **確定: ランキング・PB はリセットしない**（`courseVersion` を上げない）。理由: 有利側の小変更で、リセットするとスキン解禁の PB 条件や既存ゴーストも消える。区別が必要になった場合に備え、ランキング送信の `appVersion` で変更前後を識別できる。

---

## 3. 車両スキン機能

### 3.1 基本方針
- **見た目だけ** を変える。`CarState`・`TUNING`（`CAR_LENGTH` 4.2 m / `CAR_WIDTH` 1.8 m / `WHEELBASE` 2.6 m）・当たり判定・物理・ゴースト記録形式は一切変えない。`src/physics/` `src/gameplay/` は skin を知らない（解禁判定の純関数のみ gameplay 側に置く）。
- 既存の `CarModel` インターフェース（`render/car/CarMesh.ts`：root / body / wheels / exhausts / setLights）をそのまま満たすので、`CarView` のロール・ピッチ・ホップ・ジャンプ姿勢・アフターファイア・ブレーキ灯は全スキンで共通に動く。
- 新スキンの追加 = 「定義 1 件 + 形状ビルダー 1 関数（任意）」で済む構成にする。

### 3.2 スキン定義（`src/config/skins.ts`、実装どおり）
```ts
export const SKIN_IDS = ['default', 'hearse', 'panda'] as const;   // 追加時はここに足す
export type SkinId = (typeof SKIN_IDS)[number];

export interface SkinUnlockRule { kind: 'pb'; courseId: string; mode: GameMode; maxMs: number } // 自己ベストが maxMs 以下
export interface SkinDef {
  id: SkinId; name: string; description: string;
  style: 'sport' | 'hearse' | 'panda';                 // 形状ビルダーのキー（3.4）
  colors: { paint: string; paint2?: string; chrome?: string };
  unlock: SkinUnlockRule | null;                       // null = 最初から解禁
}
export const SKINS: readonly SkinDef[] = [
  { id: 'default', name: 'STREET RED',  style: 'sport',  unlock: null, … },
  { id: 'hearse',  name: 'REQUIEM',     style: 'hearse', unlock: { kind: 'pb', courseId: 'bayside', mode: 'timeattack', maxMs: 55_000 }, … },
  { id: 'panda',   name: 'TOUGE PANDA', style: 'panda',  unlock: { kind: 'pb', courseId: 'midtown', mode: 'timeattack', maxMs: 43_000 }, … },
];
// isSkinId / sanitizeSkinId（未知・不正 ID → 'default'）/ getSkin
```
- 解禁条件の表示文（「BAYSIDE HIGHWAY / TIME ATTACK 0:55.00 以下」）と PB 進捗はガレージ側で生成（`ui/GarageScreen.ts` の `unlockConditionText` / `unlockProgressText`）。
- medal / 複合条件は将来 `SkinUnlockRule` に kind を足して拡張する。
- 色は `config/palette.ts` に `skinHearse*` / `skinPanda*` として追加し、skins.ts から参照（ハードコード禁止ルール）。
- 将来ステージ 3（skyline）の条件は `{ kind: 'pb', courseId: 'skyline', … }` を 1 件足すだけ。

### 3.3 名称案（権利・商標配慮）
実在車名・メーカー名・型式（「AE86」「トレノ」「レビン」「TOYOTA」等）、特定作品を想起させる装飾（店名ロゴのドアデカール等）は **使わない**。

| スキン | 推奨名 | 代替案 | 備考 |
|---|---|---|---|
| デフォルト | **STREET RED** | DEFAULT / HDA-01 | 現行の赤いハッチバック |
| 霊柩車 | **REQUIEM（レクイエム）** | LAST RIDE / NOCTURNE | 宗教的意匠（宮型の社殿屋根・家紋等）は避け、**洋型**（黒塗り＋ランドー飾り）にする |
| ハチロク風 | **TOUGE PANDA（峠パンダ）** | PANDA 80s / POP-UP PANDA | 「86」を含む名称は現行メーカー車名（86 / GR86）と紛らわしいので非推奨（Q5） |

説明文案: REQUIEM「静かに、速く。最後の一本を走り切る黒い一台」／ TOUGE PANDA「白黒ツートンにリトラクタブルライト。80 年代の峠を駆けたハッチバックの面影」

### 3.4 3D 造形（`src/render/car/`）
**構成**
- 既存 `proceduralCar.ts` の `sport` / `van` 経路は **変更しない**（一般車・暴走族・リモート車が依存しているため、デフォルト車の見た目を 1 ピクセルも変えない）。
- 新規 `render/car/proceduralSkins.ts`（hearse / panda の 2 ビルダー）が `CarGeometries` と同じ形（paint / trim / glass / head / tail / reverse / tire / rim）＋ **追加パーツ** `paint2?`（第 2 塗装）/ `chrome?` を返す。tire / rim / reverse はハッチバックのものを共用。ヘルパ `box`, `pn` は `proceduralCar.ts` から export。
- `CarStyle` に `'hearse' | 'panda'`、`CarModelOptions` に `paint2?` / `chrome?` を追加。`getCarGeometries` のキャッシュキーは従来どおり style を含む。`paint2` / `chrome` があればメッシュを 1〜2 個追加するだけ（ドローコール +1〜2）。マフラーとアフターファイアのアンカーは van 以外の全スタイルで共通。
- **フットプリントは全スキン L 4.2 × W 1.8・ホイール位置（`carWheelPositions`）同一**（既存の「見た目 = 当たり判定」方針）。`exhausts` アンカーも同じ座標（アフターファイアの位置が揃う）。

**霊柩車（REQUIEM・洋型）**
- 側面プロファイル: ボンネット長め（ノーズ〜Aピラー 1.3 m）、キャビンを **テールまで延長**（`van` と同じ要領で `cbRear = −hl + 0.3`）。屋根は低くフラット（`topY` 1.30、ハッチより低い）→ ロング＆ローに見せる。全長は 4.2 m のままなので、ホイールを相対的に小さく見せる（`archR` を 0.04 縮め、ボディ下端を 0.03 下げる）ことで伸びやかさを出す。
- 塗装: 艶ありブラック（`shininess` 110）。**chrome**: グリル枠・ウィンドウモール・**リアクォーターの S 字ランドー飾り**（細い box を 3〜4 本の折れ線で構成）。
- 後席サイドガラスは **濃い紫グレーの「カーテン」色**（glass を 2 枚目のマテリアルで暗く）。ウイングなし。マフラーは 2 本出し（アンカー位置は共通）。
- 屋根上に宗教シンボルは置かない。

**ハチロク風（TOUGE PANDA）**
- 3 ドアハッチ: ボンネットは低く平ら、**角ばった楔形ノーズ**、キャビンは現行ハッチより立ち気味（Cピラーをやや前へ）、小ぶりのダックテール（ウイング代わりの段差）。
- **パンダ塗り分け**: 上半分（ベルトライン 0.62 m より上・ボンネット・ルーフ）を白 `paint`、下半分・前後バンパー・サイドモールを黒 `paint2`。押し出し形状を 2 回（上用・下用の 2 プロファイル）作って塗り分ける。
- **リトラクタブルライト**: ノーズ上面に 2 枚の蓋（`paint` 色）と、開いた時のライトポッド（head）。走行中は「開」固定（夜の高速なので常時点灯）。`CarModel` に任意の `setPopup?(open: boolean)` を追加し、COUNTDOWN 開始時に 0.3 s で開くアニメーションは **任意（Phase B）**。
- 細い黒のサイドストライプ、テールは横長一体型。ステッカー・文字は入れない（作品想起を避ける）。

**他の車描画への反映**
| 描画 | 第 1 弾 | 備考 |
|---|---|---|
| プレイヤー車（`CarView`） | 選択スキン | `new CarView(debug, skin)`、スキン変更時は `CarView.setSkin()` で model を作り直し（ジオメトリはキャッシュ、マテリアルだけ破棄。アフターファイアは新しいマフラー先端へ付け替え） |
| タイトル／コース選択のデモ車 | 選択スキン | ＝そのままガレージのプレビューになる |
| PB ゴースト・1 位ゴースト（`GhostView`） | デフォルト形状 | 第 1 弾は変更なし（ゴースト形式も不変） |
| ルーム対戦の相手車（`RemoteCarView`） | 相手の選択スキン | 3.7。未対応・不正 ID はデフォルト形状＋スロット色 |
| SNS 共有画像 | 自動反映 | `ShareImage` は 3D フレームのキャプチャを背景に使うため、追加作業なし |

### 3.5 解禁判定
- 純関数 `src/gameplay/SkinUnlock.ts`（Three.js 非依存）:
  ```ts
  isUnlocked(rule, lookup: (courseId, mode) => { bestMs: number | null; medal: Medal | null }): boolean
  evaluateUnlocks(skins, lookup, already: ReadonlySet<SkinId>): SkinId[]   // 新規に解禁されたものだけ返す
  ```
  `pb` は `bestMs !== null && bestMs <= maxMs`（**以下**。55.00 ちょうどは解禁）。ms 整数（`toMs`）で比較し浮動小数の誤差を避ける。
- **タイミング**（`Game.checkSkinUnlocks()`）
  1. **ゴール時**: `Game.finishRun` で PB 更新（newRecord）があったときに評価（DNF・クラッシュ・コースアウトは記録が更新されないので対象外）。ルーム対戦のゴールも同じ経路。
  2. **起動時（既存プレイヤーの自動解禁）**: Game 構築の最後に 1 回評価。条件を満たす PB を既に持つ人はここで解禁される。
  - 新規解禁があれば `save.unlockSkins` で保存し、**その場でトースト**「🔓 NEW SKIN — REQUIEM（コース選択の「ガレージ」で装備できます）」を 4.5 s（`SKIN_UI.TOAST_MS`）表示。保存済みの解禁は再通知しない。
  - 判定は「現行 `courseVersion` の記録」（`getBest`）で行う。一度解禁したものは `unlocked` に保存するので、将来コースが改版され PB が破棄されても **取り消さない**。
- 未実装（任意・後続）: RESULT 画面の解禁バナー／「今すぐ装備」、`?skin=` 強制適用、lil-gui の全解禁。

### 3.6 保存（`src/save/SaveStore.ts`、キー `hda.v1.save` 内）
```json
{ "version": 2, "records": { … }, "mode": "…", "settings": { … },
  "skins": { "selected": "default", "unlocked": ["default", "hearse"] } }
```
- データ version は **2 のまま**（追加フィールド。旧版のアプリで読んでも SaveStore は未知フィールドを保持するので壊れない）。
- 読み込み検証: 未知 ID は除外、`default` は常に含める、`selected` が未解禁・不正なら `default`。
- API: `getSkins()`, `setSelectedSkin(id)`（未解禁・未知は false で保存しない）, `unlockSkins(ids)`（新規分を返す）。localStorage 例外時は既存どおりメモリ保持。「NEW」バッジ用の `seen` は未実装。
- localStorage を書き換えれば解禁できてしまうが、見た目のみ・オンライン順位に影響しないので許容。

### 3.7 オンライン機能への反映（確定: B ＝ ローカル ＋ ルーム対戦の相手車）

**確定・実装済み**: ルーム対戦は入室（作成・参加）時に自分の `skinId` を `v1/rooms/$code/players/$uid/skinId` に書き（`RoomEnv.skinId`）、相手の `RemoteCarView` はそのスキン形状で描画する（スキン固有色。デフォルトはスロット色のまま）。未対応・不正 ID・フィールドなし（旧クライアント）は `sanitizeSkinId` で STREET RED にフォールバック。`database.rules.json` と `roomRules.ts`（MemoryBackend 用の同じ検証）に `skinId` の `.validate`（`^(default|hearse|panda)$` のみ）を追加。ランキング・1 位ゴーストは第 2 弾（未対応）。

検討時の表（参考）:

| 対象 | 第 1 弾（推奨） | 第 2 弾案 | Firebase ルール |
|---|---|---|---|
| ランキング（`v1/lb`） | 送らない | `skin` を送ってランキング表に小アイコン | **変更必要**（`$uid` 配下が `$other: false`。`"skin": {".validate": "newData.isString() && newData.val().length <= 16"}` を追加） |
| 1 位ゴースト（`v1/ghosts`） | デフォルト形状 | `skin` を保存し 1 位ゴーストをそのスキン形状で表示 | **変更必要**（同じく `$other: false`）。ゴーストのバイナリ形式（`GHOST.FORMAT_VERSION`）には入れない（既存ゴーストが全部無効になるため） |
| ルーム対戦（`v1/rooms/$code/players/$uid`） | 自分の車のみ自分のスキン。相手はデフォルト形状＋スロット色 | `players/$uid/skin` を入室時に書き、`RemoteCarView` がスキン形状＋スロット色の帯で表示 | **書き込み自体は現行ルールで可能**（players には `$other: false` がない）。ただし長さ・型の `.validate` を追加することを推奨 |
| SNS 共有画像 | 自動反映（3D キャプチャ） | — | 不要 |

- 未知の `skin` 値・旧クライアント（フィールドなし）は常にデフォルト形状で表示（後方互換）。
- 第 2 弾でルールを変えた場合は `database.rules.json` を `firebase deploy --only database` で反映（Spark プランで可）。

### 3.8 スキン選択 UI（ガレージ）
**入口**
- コース選択画面の下部バーに「🚗 ガレージ <small>[C]</small>」を追加（`C` は現在未使用。`V`・`G` は使用済み）。タッチ UI でも同じボタン。（「NEW」赤ドットは未実装）
- **実装**: `ui/GarageScreen.ts`。コース選択カードを隠し、画面下部のコンパクトなパネル（タイトル／横スクロールのカード列／情報 1〜2 行／ボタン）を出す。背景のデモ走行車はフォーカス中のスキンへ即時に切替（未解禁は黒シルエット）、閉じると装備中スキンに戻る。スマホ横（高さ 360〜430px）では `@media (max-height: 500px)` で全体 ≈ 170px。
- タイトル画面には置かない（ボタン数を増やさない。タイトル→任意キーでコース選択へ来るため導線は十分）。

**画面構成**（新規 `ui/GarageScreen.ts`、既存 `.menu-screen` / `.menu-box` パターン＝はみ出したら上からスクロール、を流用）
```
┌───────────── GARAGE ─────────────┐ 28px
│ [◀] [ STREET RED ][ REQUIEM 🔒 ][ TOUGE PANDA 🔒 ] [▶] │ カード 132×112px（横スクロール）
│ 名前 / 説明 1 行 / 解禁条件・あなたの PB（例 PB 56.31 → あと 1.31 s）│ 40px
│ [ 装備する ] [ 戻る ]                                    │ 44px（タッチ最小 40px）
└──────────────────────────────────┘
```
- **プレビュー**: 背景のデモ走行車（コース選択と同じ）がフォーカス中のスキンに即座に切り替わる。未解禁スキンも **シルエット（黒一色）でプレビュー**し、装備ボタンは無効化。別レンダラ・サムネイル生成は不要。
- **スマホ横画面（高さ 360〜430px）**: 縦の合計 ≈ 8（余白）+ 28 + 8 + 112 + 8 + 40 + 8 + 44 + 8 ≈ **264px** ＋セーフエリア → 360px でも収まる。`@media (max-height: 500px)` でカードを 112→96px、説明文を 1 行省略表示（`text-overflow: ellipsis`）。超えた場合は既存ルールどおり `.menu-box` が縦スクロール（`max-height: calc(100dvh − 16px − safe-area)`）。カード列は `overflow-x: auto` で横スワイプ。
- **縦画面**: カードを縦 3 段に並べる（既存の `@media (orientation: portrait)` に追記）。
- **操作**: ← → でフォーカス、Enter / Space で装備、Esc / C で戻る。タップ: カードでフォーカス、もう一度タップで装備（コース選択カードと同じ作法）。
- 状態遷移: 新しい FSM 状態は作らず、`COURSE_SELECT` 内のオーバーレイ（設定メニュー `[O]` と同じ扱い）。

---

## 4. 変更対象ファイル一覧

> 計画時の一覧。v1.0 実装では演出系（`EventBus` / `Hud` / `Sfx` / `config/audio` / `ResultScreen` / `GhostView`）は未変更、スキン形状は `render/car/proceduralSkins.ts` 1 ファイル、ランキング・1 位ゴースト（`online/ranking/*`）は対象外。テストは `tests/wallDrain.test.ts` / `tests/skins.test.ts`（新規）と `tests/wallCollision.test.ts`（更新）。

### 4.1 壁ドレイン
| ファイル | 変更 |
|---|---|
| `src/config/tuning.ts` | `WALL_DRIFT_MODE` 追加 |
| `src/config/boost.ts` | `WALL_DRAIN_*` 4 項目を `MINI_TURBO` に追加 |
| `src/physics/WallCollision.ts` | `'drain'` 時は endDrift しない |
| `src/gameplay/MiniTurbo.ts` | `drain()`・クールダウン窓・`drained` / `levelDown`・level の下方再計算 |
| `src/gameplay/RaceSim.ts` | 手順 12 に `wallHit.sev` を渡す・`drained` を公開 |
| `src/core/EventBus.ts` / `src/core/Game.ts` | `driftDrain` イベント、HUD 反映 |
| `src/ui/Hud.ts` / `src/ui/styles.css` | ゲージの赤フラッシュ |
| `src/audio/Sfx.ts` / `src/config/audio.ts` | `driftDrain` SE |
| `src/debug/DebugPanel.ts` | 新パラメータ・モード切替 |
| `docs/SPEC.md` | 2.9・3.4 終了条件表・3.6・1.4 の手順 12 |

### 4.2 スキン
| ファイル | 変更 |
|---|---|
| `src/config/skins.ts`（新規） | `SKINS` 定義 |
| `src/config/palette.ts` | スキン色 |
| `src/gameplay/SkinUnlock.ts`（新規） | 解禁判定の純関数 |
| `src/save/SaveStore.ts` | `skins` フィールドの読み書き・検証 |
| `src/render/car/CarMesh.ts` | `CarModelOptions.model / colors`、任意 `setPopup` |
| `src/render/car/proceduralCar.ts` | ヘルパ export、model 分岐、`paint2` / `chrome` メッシュ（sport/van の形状は不変） |
| `src/render/car/skins/hearse.ts` / `panda.ts`（新規） | 形状ビルダー |
| `src/render/CarView.ts` / `src/render/GhostView.ts` | スキン指定・`setSkin()` |
| `src/core/Game.ts` | 起動時評価・ゴール時評価・`result.unlockedSkins`・スキン適用 |
| `src/ui/GarageScreen.ts`（新規） / `src/ui/CourseSelect.ts` / `src/states/CourseSelectState.ts` | ガレージ UI・入口ボタン・`C` キー |
| `src/ui/ResultScreen.ts` / `src/ui/Popups.ts` or `UpdateToast` 流用 | 解禁バナー・起動時トースト |
| `src/ui/styles.css` | ガレージ・バナーのスタイル（短い横画面のメディアクエリ含む） |
| `src/debug/DebugPanel.ts` / URL パラメータ処理 | `?skin=`・全解禁 |
| （第 2 弾のみ）`database.rules.json` / `src/online/ranking/*` / `src/online/mp/Room.ts` / `src/render/RemoteCarView.ts` | `skin` フィールド |
| `docs/SPEC.md` / `docs/TASKS.md` / `CLAUDE.md`（`?skin=` 追記） | 仕様反映 |

---

## 5. テスト計画

### 5.1 自動テスト（Vitest）
| テスト | 内容 |
|---|---|
| `tests/wallCollision.test.ts`（更新） | 既存「hard hit cancels」を `'drain'` 既定で「cancel しない・`sev` は従来値」に変更。`WALL_DRIFT_MODE='cancel'` で旧挙動が残ることも検証 |
| `tests/miniTurbo.test.ts`（更新） | sev 別の減少量（表 2.2 の値 ±0.01）／`MIN_SEV` 未満は減らない／窓内の多段ヒットは最大値分のみ／窓明けは再び減る／0 で下げ止まり／level の下方再計算と `levelDown`／空中は減らない／release と同ステップの接触で発動レベルが変わらない |
| `tests/drift.test.ts`（追加） | 50 m/s・タイトドリフトで壁に 10° 接触 → drifting 継続、その後 release で残チャージの段階が発動 |
| `tests/determinism.test.ts` | 同入力・同シードで 2 回走らせて一致（既存テストがそのまま通ること） |
| `tests/e2e.*.test.ts` | ボットのタイム上限・接触回数の既存閾値内に収まること（必要なら SPEC 8.1 表の実測値を更新） |
| `tests/skinUnlock.test.ts`（新規） | 55.00 ちょうど解禁／55.01 不可／bestMs null 不可／モード違い（survival）不可／コース違い不可／既解禁は返さない |
| `tests/saveStore.test.ts`（更新） | `skins` の既定値・未知 ID 除外・未解禁 selected → default・未知フィールド保持・ストレージ例外時 |
| `tests/skinMesh.test.ts`（新規、Three.js をそのまま Node で生成） | 各スキンのバウンディングボックスが L×W（+バンパー等の許容 0.05 m）内／ホイール位置が `carWheelPositions` と一致／`exhausts` が 2 個・座標一致／sport のジオメトリ頂点数が変更前と同一（デフォルト車の不変確認） |
| `tests/menus.test.ts`（更新） | ガレージの開閉・キー操作・未解禁で装備不可 |

### 5.2 手動確認
- `npm run dev` → `?course=1&mode=timeattack` で壁に浅く／深く当てて HUD・SE・継続を確認、lil-gui で `WALL_DRIFT_MODE` を切り替えて比較。
- `?debug=1&skin=hearse` / `skin=panda` で 3 コースを走り、ロール・ホップ・ジャンプ・アフターファイア・ブレーキ灯・ゴーストの見た目を確認。
- DevTools のデバイスモードで **横 740×360 / 915×412 / 932×430** と縦表示でガレージ・解禁バナーが見切れないこと。
- 既存セーブ（PB 55 秒以下）を入れた状態で起動 → 自動解禁トーストが 1 回だけ出ること。
- `npm test` / `npm run build`。

---

## 6. 確定事項（2026-12-15 回答）

| 項目 | 確定 |
|---|---|
| Q1 減少モデル | **A**: sev 比例の固定量 `0.30 + 0.90·sev`（最大 1.2）＋ 0.4 s クールダウン（窓内は最大ヒット分のみ）。ランキング・PB はリセットしない |
| Q2 ゲージ 0 | **A**: ドリフト継続、0 から再チャージ |
| Q3 TOUGE PANDA 条件 | **MIDTOWN LOOP TIME ATTACK 43.00 秒以下**（REQUIEM は BAYSIDE HIGHWAY TIME ATTACK 55.00 秒以下） |
| Q4 オンライン | **B**: ルーム対戦の相手車にスキン同期（`players/$uid/skinId`、ルールに `.validate` 追加）。ランキング・1 位ゴーストは対象外 |
| Q5 名称 | **A**: STREET RED / REQUIEM / TOUGE PANDA |
| 不変 | 一般車接触・大幅減速・クラッシュ・コースアウトの cancel、既存ランキング・PB、性能・当たり判定・ゴースト形式 |

### （参考）実装前の確認事項（回答済み）

**Q1. 壁接触時のゲージ減少量のモデル**
- **A（推奨）**: sev 比例の固定量（0.30 + 0.90·sev、最大 1.2＝約 1 段階）＋ 0.4 s クールダウン
- B: 現在のチャージの割合（例 20〜50%）→ 溜めるほど大きく失う
- C: 強い接触（sev ≥ 0.5）で 1 段階ダウン、弱い接触は減らない（わかりやすいが段階の途中が扱いにくい）
- ※いずれもランキング・PB は **リセットしない** 前提（リセットしたい場合はその旨を）

**Q2. ゲージ 0 になったとき**
- **A（推奨）**: ドリフト継続（0 から溜め直し可能）
- B: ドリフトも解除（cancel と同じ扱い。0 からの溜め直しはできない）

**Q3. ハチロク風スキンの解禁条件（MIDTOWN LOOP 40.00 秒以下）**
現行 midtown（v3）の金メダルは **47.00 s**、想定タイムは 44〜52 s、ボットは約 55.7 s。40.00 s は平均 46.6 m/s（ヘアピン 2 つを含む周回で全開巡航速度 ≒ 50 m/s 並み）で、**現状の車性能では到達不能の可能性が高い**。
- A: 40.00 s のまま（実プレイで到達実績がある場合）
- **B（推奨）**: 45.00 s（金メダル −2 s。上級者向けの目標）
- C: 47.00 s（＝金メダル取得で解禁）
- ※BAYSIDE の 55.00 s は金 52 / 銀 57 の間で妥当と判断（そのまま）

**Q4. オンラインへの反映範囲**
- **A（推奨）**: 第 1 弾はローカルのみ（自車・PB ゴースト・共有画像）。Firebase ルール変更なし
- B: A ＋ ルーム対戦の相手車にもスキン表示（`players/$uid/skin`。書き込みは現行ルールで可、`.validate` 追加を推奨）
- C: B ＋ ランキング表示・1 位ゴーストにもスキン（`lb` / `ghosts` のルール変更が必須）

**Q5. スキン名**
- **A（推奨）**: STREET RED / REQUIEM（洋型霊柩車）/ TOUGE PANDA
- B: DEFAULT / LAST RIDE / PANDA 80s
- C: 任意の名称を指定（「86」を含む名称は商標的に非推奨）
