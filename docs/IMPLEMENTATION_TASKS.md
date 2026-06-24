# IMPLEMENTATION_TASKS — 実装タスク

フェーズごとに進める。各フェーズ完了時に作業報告（実施内容/作成・変更ファイル/確認内容/未完了/次の作業）を行う。

## フェーズ0：準備（完了）

- [x] リポジトリ状態確認（ブランチ `feature/static-html-mvp`、コミットなし）
- [x] `docs/MVP_SPEC.md`
- [x] `docs/DESIGN.md`
- [x] `docs/BEST_PRACTICES.md`
- [x] `docs/TEST_PLAN.md`
- [x] `docs/IMPLEMENTATION_TASKS.md`

## フェーズ1：UIスケルトン（HTML/CSS）

- [ ] `index.html` 骨組み（ダークテーマ、CSS変数）
- [ ] ヘッダー（緑角丸アイコン / アプリ名 / System Ready）
- [ ] タイトル・説明文
- [ ] 入力フォーム（出力形式/JPEG品質）
- [ ] 詳細設定に「元画像との差分で自然な赤色を除外」（既定ON）＋「差分しきい値」スライダー
- [ ] アップロード2枠（D&D + クリック、プレビュー枠）
- [ ] 詳細設定（折りたたみ `<details>`、各スライダー/数値）
- [ ] メイン/補助ボタン
- [ ] 結果エリア（元/BBox/AI判定 の3枠 + DLボタン群）
- [ ] レスポンシブ（max-width:860px で縦並び）
- 確認：レイアウト崩れなし（T14）

## フェーズ2：ファイル入出力アダプタ

- [ ] D&D / ファイル選択ハンドラ
- [ ] バリデーション（MIME+拡張子、MIME空時はmagic number、SVG/HTML/テキスト/破損拒否、10MB、`Image.decode()`）
- [ ] プレビュー・ファイル名・サイズ(px)・容量表示・クリア
- [ ] `state` 管理
- 確認：T01,T02,T03,T04

## フェーズ3：画像処理コア（純粋関数）

- [ ] `rgbToHsv`
- [ ] `maskOptsFromSettings`（HSV+RGB優位の判定条件を一元生成）
- [ ] `isRed`（HSV + R-G/R-B優位 + 最低R + 明度範囲）
- [ ] `buildRedMask`（redCount集計）
- [ ] `colorDiff`（RGB距離）/ `buildNewRedMask`（元画像差分で新規赤のみ採用・既定ON）
- [ ] `denoise`（線保存型・単一パス・既定0）
- [ ] `dilate`
- [ ] `transformMask`（dx/dy/scale, **画像中心基準**・拡大縮小→X/Y移動・累積なし）
- [ ] `countMask` / `countDiff`（後処理0・変更0検知）
- [ ] `compositeOverlay`
- [ ] `detectImageSignature` / `classifyUpload`（ファイル検証の純粋化）
- [ ] サイズ整合・アスペクト比チェック
- 確認：セルフテスト（`?selftest=1` / `node tests/imgproc.test.mjs`）全PASS、T05,T06,T07,T08,T09,T15

## フェーズ4：生成・出力・ダウンロード

- [ ] 「生成」フロー結線（設定読取→元/BBoxを元画像サイズへ整列→新規赤マスク(差分)→後処理→後処理後0画素チェック→合成→変更0チェック→結果描画）
- [ ] 出力Canvas（元画像と同サイズ、UI無し）
- [ ] AI判定画像DL（PNG/JPEG + 品質、`toBlob`）
- [ ] 赤色マスクDL（PNG）※公開版は非表示・`?dev=1` のみ
- [ ] 処理情報JSON DL ※公開版は非表示・`?dev=1` のみ
- [ ] リセット（全初期化：入力画像・結果・詳細設定・出力形式・JPEG品質）
- 確認：T10,T11,T12,T13,T16

## フェーズ5：仕上げ

- [ ] エラーメッセージ日本語化・配置調整
- [ ] 生成中のボタン無効化・状態表示
- [ ] 単一ファイル完結・ゼロ依存の最終確認（`file://`）
- [ ] ファイルサイズ確認（5MB制約・本体数十KB目標）
- [ ] `README.md`（使い方・公開手順）
- [ ] 全テスト観点 T01–T16 通し確認
- [ ] コミット

## 成果物チェック（完了条件）

- [ ] `docs/` 文書一式
- [ ] `index.html` 動作
- [ ] HTML Hub アップロード可能構成
- [ ] 元/BBox読込 → 赤抽出 → 合成 → 生成
- [ ] PNG/JPEG DL
- [ ] ダークテーマ（HTML Hub 準拠）
- [ ] README あり
- [ ] 静的HTMLとして成立
