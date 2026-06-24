/*
 * Node テストハーネス（外部依存ゼロ・ビルド不要）。
 *
 * index.html は単一ファイルで公開するため、画像処理コア（window.imgproc に束ねた
 * 純粋関数群）を分割せずに保つ。本テストは index.html から imgproc の IIFE を
 * テキスト抽出し、ImageData ポリフィルを注入して eval し、共通の self-test と
 * 4K規模パイプラインを Node 上で検証する。
 *
 * 実行: node tests/imgproc.test.mjs
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(__dirname, "..", "index.html"), "utf8");

// --- ImageData ポリフィル（ブラウザの ImageData と同等のI/F） ---
class ImageDataPoly {
  constructor(a, b, c) {
    if (typeof a === "number") {
      this.width = a;
      this.height = b;
      this.data = new Uint8ClampedArray(a * b * 4);
    } else {
      this.data = a;
      this.width = b;
      this.height = c;
    }
  }
}

// --- index.html から imgproc IIFE を抽出 ---
const startMarker = "const imgproc = (function ()";
const endMarker = "window.imgproc = imgproc;";
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
if (start === -1 || end === -1) {
  console.error("imgproc IIFE を index.html から抽出できませんでした。");
  process.exit(2);
}
const iifeSource = html.slice(start, end); // `const imgproc = (function(){...})();`

// ImageData をパラメータとして注入して評価
const factory = new Function("ImageData", iifeSource + "\n; return imgproc;");
const imgproc = factory(ImageDataPoly);

let totalPass = 0;
let totalFail = 0;
const fails = [];
function check(cond, msg) {
  if (cond) totalPass++;
  else { totalFail++; fails.push(msg); }
}

// --- 共通 self-test を実行 ---
const r = imgproc.selfTest(ImageDataPoly);
totalPass += r.pass;
totalFail += r.fail;
r.failures.forEach((m) => fails.push("selfTest: " + m));
console.log(`[selfTest] ${r.pass} passed, ${r.fail} failed`);

// --- 4K 画像パイプライン（メモリ/性能 + マスク外不変 + 変更画素>0） ---
(function fourKPipeline() {
  const W = 3840, H = 2160;
  const t0 = Date.now();
  const id = new ImageDataPoly(W, H);
  // 背景を中間グレーで埋める（マスク外画素が一致するか検証するため非ゼロにする）
  for (let i = 0; i < W * H; i++) {
    const j = i * 4;
    id.data[j] = 120; id.data[j + 1] = 120; id.data[j + 2] = 120; id.data[j + 3] = 255;
  }
  // 太さ3pxの純赤BBox枠を内側に描画
  const rectX0 = 200, rectY0 = 150, rectX1 = W - 200, rectY1 = H - 150, thick = 3;
  function inFrame(x, y) {
    const onV = (x >= rectX0 && x <= rectX1 && (Math.abs(y - rectY0) < thick || Math.abs(y - rectY1) < thick));
    const onH = (y >= rectY0 && y <= rectY1 && (Math.abs(x - rectX0) < thick || Math.abs(x - rectX1) < thick));
    return onV || onH;
  }
  for (let y = rectY0 - thick; y <= rectY1 + thick; y++) {
    for (let x = rectX0 - thick; x <= rectX1 + thick; x++) {
      if (inFrame(x, y)) {
        const j = (y * W + x) * 4;
        id.data[j] = 220; id.data[j + 1] = 38; id.data[j + 2] = 38;
      }
    }
  }

  const opt = imgproc.maskOptsFromSettings({ sensitivity: 50, minSat: 0.35, minVal: 0.25 });
  const built = imgproc.buildRedMask(id, opt);
  check(built.redCount > 0, "4K: 赤枠を検出");

  // 既定 denoise=0 / dilate=1 / transform 恒等
  let mask = imgproc.denoise(built.mask, W, H, 0);
  mask = imgproc.dilate(mask, W, H, 1);
  mask = imgproc.transformMask(mask, W, H, { dx: 0, dy: 0, scale: 1 });
  const finalCount = imgproc.countMask(mask);
  check(finalCount > 0, "4K: 後処理後マスク>0");

  // 元画像を別バッファに複製して合成（元データ不変を確認）
  const src = new ImageDataPoly(W, H);
  src.data.set(id.data);
  const out = imgproc.compositeOverlay(src, mask, { color: imgproc.RED, opacity: 0.6 });

  // マスク外画素が完全一致するか（全画素検査）
  let outsideMismatch = 0;
  for (let i = 0; i < W * H; i++) {
    if (mask[i] !== 255) {
      const j = i * 4;
      if (out.data[j] !== src.data[j] || out.data[j + 1] !== src.data[j + 1] ||
          out.data[j + 2] !== src.data[j + 2] || out.data[j + 3] !== src.data[j + 3]) {
        outsideMismatch++;
      }
    }
  }
  check(outsideMismatch === 0, "4K: マスク外画素は元画像と完全一致 (mismatch=" + outsideMismatch + ")");

  const changed = imgproc.countDiff(src, out);
  check(changed > 0, "4K: 変更画素>0 (" + changed + ")");
  check(changed <= finalCount, "4K: 変更画素はマスク画素数以内");

  console.log(`[4K] ${W}x${H} pipeline OK in ${Date.now() - t0}ms (mask=${finalCount}, changed=${changed})`);
})();

// --- 実画像に近い検証（ケースA/B/C） ---
const opt = imgproc.maskOptsFromSettings({ sensitivity: 50, minSat: 0.35, minVal: 0.25 });
const dopt = Object.assign({}, opt, { useDiff: true, diffThreshold: 60 });

function newImg(w, h, fill) {
  const id = new ImageDataPoly(w, h);
  for (let i = 0; i < w * h; i++) {
    const j = i * 4;
    id.data[j] = fill[0]; id.data[j + 1] = fill[1]; id.data[j + 2] = fill[2]; id.data[j + 3] = 255;
  }
  return id;
}
function fillRect(id, w, x0, y0, rw, rh, c) {
  for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
    const j = (y * w + x) * 4; id.data[j] = c[0]; id.data[j + 1] = c[1]; id.data[j + 2] = c[2]; id.data[j + 3] = 255;
  }
}
function strokeRect(id, w, x0, y0, rw, rh, t, c) {
  fillRect(id, w, x0, y0, rw, t, c);            // top
  fillRect(id, w, x0, y0 + rh - t, rw, t, c);   // bottom
  fillRect(id, w, x0, y0, t, rh, c);            // left
  fillRect(id, w, x0 + rw - t, y0, t, rh, c);   // right
}
function maskHasInRect(mask, w, x0, y0, rw, rh) {
  for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) if (mask[y * w + x] === 255) return true;
  return false;
}
function maskCountInRect(mask, w, x0, y0, rw, rh) {
  let c = 0; for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) if (mask[y * w + x] === 255) c++; return c;
}

const RED = [220, 38, 38], GRAY = [128, 128, 128], DARKRED = [110, 12, 12];

// ケースA：元画像に鮮やかな赤い四角（左上）。BBoxはそれを保持しつつ別位置（右下）に赤枠追加。
(function caseA() {
  const w = 120, h = 80;
  const src = newImg(w, h, GRAY);
  fillRect(src, w, 10, 10, 25, 25, RED);                 // 元画像由来の赤い四角
  const bbox = newImg(w, h, GRAY);
  fillRect(bbox, w, 10, 10, 25, 25, RED);                // 同じ赤い四角（そのまま）
  strokeRect(bbox, w, 75, 45, 35, 28, 3, RED);           // 追加された赤BBox枠
  const m = imgproc.buildNewRedMask(bbox, src, dopt);
  const originalRedKept = maskCountInRect(m.mask, w, 10, 10, 25, 25); // 0であるべき
  const addedBox = maskHasInRect(m.mask, w, 75, 45, 35, 28);          // trueであるべき
  check(originalRedKept === 0, "ケースA: 元画像由来の赤い四角は抽出されない (=" + originalRedKept + ")");
  check(addedBox === true, "ケースA: 追加されたBBox赤枠だけ抽出される");
})();

// ケースB：暗い赤色の製品。BBoxで製品上に明るい赤枠を追加。
(function caseB() {
  const w = 120, h = 80;
  const src = newImg(w, h, GRAY);
  fillRect(src, w, 30, 20, 60, 45, DARKRED);             // 暗赤の製品（広い面積）
  const bbox = newImg(w, h, GRAY);
  fillRect(bbox, w, 30, 20, 60, 45, DARKRED);            // 製品そのまま
  strokeRect(bbox, w, 28, 18, 64, 49, 3, RED);           // 明るい赤枠を追加
  const m = imgproc.buildNewRedMask(bbox, src, dopt);
  const productInterior = maskCountInRect(m.mask, w, 40, 30, 40, 25); // 製品内部（枠以外）は0であるべき
  const brightFrame = maskHasInRect(m.mask, w, 28, 18, 64, 3);        // 上辺の明るい枠は抽出
  check(productInterior === 0, "ケースB: 暗赤の製品全体は赤マスクにしない (interior=" + productInterior + ")");
  check(brightFrame === true, "ケースB: 追加された明るい赤枠は抽出する");
})();

// ケースC：JPEG圧縮差のみ（BBox追加なし）。
(function caseC() {
  const w = 100, h = 60;
  const src = newImg(w, h, GRAY);
  fillRect(src, w, 20, 15, 40, 30, RED);                 // 元画像の赤
  const bbox = newImg(w, h, GRAY);
  fillRect(bbox, w, 20, 15, 40, 30, [216, 41, 35]);      // 同じ赤のJPEG圧縮差程度
  const m = imgproc.buildNewRedMask(bbox, src, dopt);
  check(m.redCount === 0, "ケースC: JPEG圧縮差のみ→新規赤0でエラー扱い (redCount=" + m.redCount + ")");
})();

// --- 1920x1080 処理 + 連続5回生成で累積しない ---
(function repeatNoAccumulation() {
  const w = 1920, h = 1080;
  const src = newImg(w, h, GRAY);
  const bbox = newImg(w, h, GRAY);
  strokeRect(bbox, w, 400, 300, 900, 500, 4, RED);       // 追加赤枠
  let firstCount = -1, stable = true;
  const t0 = Date.now();
  for (let k = 0; k < 5; k++) {
    const m = imgproc.buildNewRedMask(bbox, src, dopt);
    let mask = imgproc.denoise(m.mask, w, h, 0);
    mask = imgproc.dilate(mask, w, h, 1);
    mask = imgproc.transformMask(mask, w, h, { dx: 5, dy: -3, scale: 1.2 });
    const c = imgproc.countMask(mask);
    if (k === 0) firstCount = c; else if (c !== firstCount) stable = false;
  }
  check(firstCount > 0, "1920x1080: 追加赤枠を検出・変換後>0");
  check(stable, "連続5回生成で変換が累積しない（毎回同一画素数）");
  console.log(`[HD] 1920x1080 x5 in ${Date.now() - t0}ms (mask=${firstCount}, stable=${stable})`);
})();

// --- 結果出力 ---
if (fails.length) {
  console.log("\n--- FAILURES ---");
  fails.forEach((m) => console.log("  FAIL: " + m));
}
console.log(`\nTOTAL: ${totalPass} passed, ${totalFail} failed`);
process.exit(totalFail === 0 ? 0 : 1);
