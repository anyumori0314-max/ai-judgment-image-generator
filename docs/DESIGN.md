# DESIGN — 設計書

## 1. アーキテクチャ方針

- **単一HTML完結**：`index.html` に HTML / CSS / JS を内包する（外部依存ゼロ）。
- 配信は静的のみ。`file://` でもローカルで開いて動作する。
- すべての画像処理はブラウザ内（Canvas API）で完結。アップロード画像は外部送信しない。
- 画像処理ロジックは **純粋関数に近い形** で分離し、UI と疎結合にする。

### なぜ単一ファイルか

HTML Hub のような「`.html` を上げて配信」する環境と 5MB 制約に最も適合し、リンク切れ・相対パス事故が起きない。開発時の可読性のため、JS を `src/` に分割してもよいが、**最終公開物は結合済みの `index.html`** とする（分割した場合のビルド方針は §8）。

## 2. ファイル構成

```
ai-judgment-image-generator/
├─ index.html            # 公開物（HTML+CSS+JSを内包）
├─ README.md             # 使い方
└─ docs/
   ├─ MVP_SPEC.md
   ├─ DESIGN.md
   ├─ BEST_PRACTICES.md
   ├─ TEST_PLAN.md
   └─ IMPLEMENTATION_TASKS.md
```

> 開発中に JS を分けたい場合は `src/imageProcessing.js` 等に置き、最終的に `index.html` へインライン化する。MVP は最初から単一ファイルで進める。

## 3. 画面レイアウト

```
┌───────────────────────────────────────────────────────────┐
│ [■]  AI Judgment Image                        ● System Ready│  ← ヘッダー
├───────────────────────────────────────────────────────────┤
│  AI判定画像ジェネレーター                                    │
│  元画像と赤いBBox付き画像を…生成します。                      │
│                                                             │
│  ┌── 入力 ───────────────┐  ┌── アップロード ─────────────┐ │
│  │ 出力形式 (PNG/JPEG)    │  │ ┌ 元画像 D&D ┐ ┌ BBox D&D ┐ │ │
│  │ JPEG品質 [====o--]     │  │ │ preview    │ │ preview   │ │ │
│  │                       │  │ └───────────┘ └──────────┘ │ │
│  └───────────────────────┘  └────────────────────────────┘ │
│                                                             │
│  ▸ 詳細設定（折りたたみ）                                    │
│                                                             │
│  [ AI判定画像を生成 ]   [ 入力をリセット ]                   │
│                                                             │
│  ┌ 結果 ─────────────────────────────────────────────────┐ │
│  │ [元画像] [BBox画像] [AI判定画像]                        │ │
│  │ [AI判定画像をDL]  (?dev=1時のみ:[マスクDL][JSON DL])    │ │
│  └────────────────────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────┘
```

- 1画面構成。PC優先。`@media (max-width: 860px)` で縦並びに切替。

## 4. 画像処理パイプライン

```
loadImage(file) x2          元画像 / BBox画像
        │
        ▼
getImageData(src), getImageData(bbox)  両者を「元画像サイズ」へ揃えて画素取得
        │
        ▼
buildNewRedMask(bbox, src, opts)     新規赤色マスク Uint8Array(w*h) 0/255
   = isRed(bbox画素) AND colorDiff(src画素, bbox画素) >= diffThreshold
   （元画像由来の赤を除外。差分は拡大縮小・補正の前に判定）
        │
        ▼
denoise(mask, level)                 線保存型の孤立点除去（単一パス・既定0）
        │
        ▼
dilate(mask, iterations)             3x3 膨張
        │
        ▼
transformMask(mask, {dx,dy,scale})   画像中心基準で拡大縮小 → X/Y平行移動
        │
        ▼
countMask(mask)                      後処理後の有効画素数。0ならエラー
        │
        ▼
compositeOverlay(srcImage, mask, {color,opacity})  元画像へ赤を合成
        │
        ▼
countDiff(src, out)                  変更画素数。0ならエラー
        │
        ▼
canvas.toBlob(type, quality)         PNG / JPEG 出力
```

> すべてのマスク処理は **元画像サイズ基準** で行う。元画像・BBox画像はともに元画像サイズの Canvas へ描画してから画素取得し、同一座標系で差分判定する。

### 4.1 RGB→HSV 変換

標準的な変換を使用（H:0–360, S:0–1, V:0–1）。

```
r,g,b ∈ [0,1]
max = max(r,g,b), min = min(r,g,b), d = max-min
V = max
S = max===0 ? 0 : d/max
H: d===0 → 0
   max===r → 60 * (((g-b)/d) mod 6)
   max===g → 60 * ((b-r)/d + 2)
   max===b → 60 * ((r-g)/d + 4)
   （負なら +360）
```

### 4.2 赤色判定

赤は色相 0° 付近で 360° をまたぐ。HSV だけでは茶色（例 `rgb(165,42,42)`）・錆色・オレンジ・背景の赤系物体まで拾うため、**RGBの赤優位** を併用する。判定条件は `maskOptsFromSettings()` が UI 設定から一元生成する。

```
hueTol       = lerp(8, 40, sensitivity/100)        // 感度0で±8°, 100で±40°
dom          = round(lerp(170, 80, sensitivity/100)) // 赤優位しきい値（既定:感度50で125）
minRed       = max(60, round(minVal*200))
isRedHue(H)  = (H <= hueTol) || (H >= 360 - hueTol)
isRed(px)    = isRedHue(H)
             && S >= minSat && V >= minVal && V <= maxVal(=1)
             && R >= minRed
             && (R - G) >= dom && (R - B) >= dom
```

- `minSat`,`minVal` は UI の最小彩度・最小明度（0–1へ正規化）。
- `R-G`/`R-B` の優位条件で、純赤・暗い赤線・アンチエイリアス赤は残しつつ、茶/錆/ピンク/オレンジ/背景赤を除外する。

### 4.2.5 新規赤色マスク（元画像との差分）— `buildNewRedMask`

色判定 `isRed` だけでは、元画像にもともと存在する赤（赤い製品・背景・表示灯・ラベル・赤い文字など）まで採用してしまう。これを避けるため、元画像とBBox画像を **同一サイズ・同一座標** で比較し、「BBox画像で赤」かつ「元画像との色差が十分」な画素のみ採用する。

```
colorDiff(p1, p2) = sqrt((r1-r2)^2 + (g1-g2)^2 + (b1-b2)^2)   // RGBユークリッド距離

採用 isNewRed(i) = isRed(bbox[i]) AND colorDiff(src[i], bbox[i]) >= diffThreshold
mask[i] = isNewRed(i) ? 255 : 0
```

- `diffThreshold` 既定 60（UI「差分しきい値」0–150）。JPEG圧縮差（通常 < 20）は除外、新規追加赤（色差大）は採用。
- **差分は拡大縮小・X/Y補正の前**（マスク生成段階）で判定する。
- `useDiff === false`（UIチェックOFF）または元画像が無い場合は、BBox単体の `isRed` 抽出にフォールバックする。
- マスクの 255 画素数 `redCount` を集計。`redCount === 0`（＝新規赤なし）ならエラー。
- **既知の制限**：Geminiが構図自体を変えると src と bbox の画素が対応せず差分が破綻するため、同一構図（位置不変）を前提とする。

### 4.3 ノイズ除去（denoise）— 線保存型

細線（1px/2px枠・アンチエイリアス枠）を壊さないよう、反復収縮をやめ **単一パス** で「赤近傍が少なすぎる画素」だけを除去する。`level` は除去に必要な赤近傍数のしきい値。**既定は 0**（無処理）で、詳細設定からユーザーが明示的に有効化できる。

```
denoise(mask, w, h, level):
  if level <= 0: return copy(mask)            // 何もしない（既定）
  for each red pixel p:
    keep if count8neighbors(==255) >= level   // level未満なら除去
```

- `level 1`：完全に孤立した点だけ除去（あらゆる線を保持）。
- `level 2`：近傍<2 を除去。閉じた1px枠（各画素の近傍2）は完全に残る。
- `level 3`：近傍<3 を除去（直線状の1px本体も削れる強モード。ユーザーが明示選択時のみ）。

> 後処理（denoise/dilate/transform）後に `countMask(mask) === 0` なら生成成功にせずエラー。さらに合成後 `countDiff(src,out) === 0`（不透明度0等で元画像と同一）もエラーとし、無音の「変化なし成功」を防ぐ。

### 4.4 マスク膨張（dilate）

3x3 構造要素で 255 近傍が1つでもあれば 255 に。`iterations` 回。領域がやや痩せたBBoxを補完。

### 4.5 マスク変換（transformMask）— 画像中心基準

拡大率 `scale` を **画像中心** `(w/2, h/2)` 基準で適用し、**その後に** 平行移動 `dx,dy`（px）を加える（マスクの重心には依存しない）。最近傍サンプリング。

```
cx, cy = w/2, h/2                       // 常に画像中心（重心ではない）
順変換: dst = center + (src - center) * scale + offset    // 拡大縮小 → 平行移動
逆変換: src = center + (dst - center - offset) / scale
for each dst(x,y):
  sx = cx + (x - cx - dx) / scale
  sy = cy + (y - cy - dy) / scale
  dst = (in range && mask[round(sy)*w+round(sx)]==255) ? 255 : 0
```

- `scale=1, dx=0, dy=0` は恒等（元マスクと完全一致、早期 return）。
- `scale>1` は画像中心から外側へ拡大、`scale<1` は中心へ縮小。
- 画像外へ出た画素は範囲チェックで安全にクリップ。
- 純粋関数で毎回元マスクから変換するため、連続生成しても **累積しない**。
- 重心基準を廃止したことで、マスク位置が違っても基準点は常に画像中心。

### 4.6 サイズ整合

- 整合性チェック：`|aspectSrc - aspectBbox| / aspectSrc > 0.05`（5%）でエラー。
- **元画像・BBox画像をともに元画像サイズの Canvas へ描画してから getImageData** し、同一座標系で差分・マスク生成する（マスクは常に元画像サイズ）。サイズが違う BBox は描画時に元画像サイズへスケーリングされる。

### 4.7 合成（compositeOverlay）

```
out = copy(srcImageData)            // 元画像サイズ
for each pixel i where mask[i]==255:
  out.r = lerp(src.r, RED.r, opacity)
  out.g = lerp(src.g, RED.g, opacity)
  out.b = lerp(src.b, RED.b, opacity)
RED = (220, 38, 38)  // 視認性の高い赤（#DC2626）
```

- 出力 Canvas は元画像と同サイズ。UI要素は一切描かない。

## 5. 純粋関数の分離（テスト容易性）

副作用なし・入出力が明確な関数群（`window.imgproc` に束ねる）：

| 関数 | 入力 | 出力 |
| --- | --- | --- |
| `rgbToHsv(r,g,b)` | 0–255 | `{h,s,v}` |
| `maskOptsFromSettings(settings)` | `{sensitivity,minSat,minVal}` | 判定opts（hueTol/dom等） |
| `isRed(r,g,b,opts)` | 画素+設定 | boolean |
| `buildRedMask(imageData,opts)` | ImageData | `{mask:Uint8Array, redCount}` |
| `colorDiff(r1,g1,b1,r2,g2,b2)` | 2画素 | number（RGB距離） |
| `buildNewRedMask(bboxData,srcData,opts)` | ImageData×2+設定 | `{mask, redCount, usedDiff}` |
| `denoise(mask,w,h,level)` | マスク | Uint8Array（線保存・単一パス） |
| `dilate(mask,w,h,iter)` | マスク | Uint8Array |
| `transformMask(mask,w,h,opts)` | マスク | Uint8Array（画像中心基準・scale→offset） |
| `countMask(mask)` | マスク | number（255画素数） |
| `compositeOverlay(srcData,mask,opts)` | ImageData+マスク | ImageData |
| `countDiff(aData,bData)` | ImageData×2 | number（差分画素数） |
| `detectImageSignature(bytes)` | 先頭バイト | `'png'\|'jpeg'\|null` |
| `classifyUpload(meta)` | `{name,type,size,maxBytes,signature}` | エラー文字列\|null |
| `selfTest(ImageDataCtor)` | ImageData実装 | `{pass,fail,failures}` |

DOM 依存（`loadImage`, `toBlob`, ダウンロード）は別レイヤー。Node からは `index.html` の `imgproc` を抽出して `selfTest` を実行できる（`tests/imgproc.test.mjs`）。

## 6. 状態管理

最小限のグローバル状態オブジェクト：

```js
const state = {
  srcImage: null,   // {img, width, height, file}
  bboxImage: null,  // 同上
  result: null,     // {canvas, maskCanvas, info}
};
```

UI から設定値を読み取り → 処理 → `state.result` 更新 → プレビュー反映。

## 7. エラーハンドリング方針

- 入力検証エラー：該当アップロード欄付近にインラインメッセージ。
- 処理エラー（赤なし・サイズ不一致）：結果エリアにアラート表示し、生成中断。
- 例外は `try/catch` で捕捉しユーザー向け日本語メッセージへ変換。

## 8. 開発と公開の差分

- 開発中に分割した場合でも、公開直前に1ファイルへ結合し `index.html` のみで完結を確認する。
- 外部CDN・フォント・画像アセットは使わない（アイコンはCSS/インラインSVGで描画）。

## 9. ブラウザ対応

- 最新 Chrome / Edge / Firefox / Safari。
- 使用API：Canvas 2D, `toBlob`, `FileReader`/`createObjectURL`, `Image.decode()`。いずれも広くサポート。
