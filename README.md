# 解読工房

ComfyUI で保存した画像（PNG・WebP・JPEG）や workflow.json から、生成に使ったプロンプト・シード・サンプラー・モデル・LoRA を読み出して表示する単体HTMLツールです。

- 使い方：`解読工房.html` をブラウザで開き、画像をドロップ（クリックで選択、Ctrl+V で貼り付けも可）
- 読み込んだ画像やプロンプトは PC の外に送りません（ネットにつながっていなくても動きます）

## 開発の進め方
- 決まりごとは [AGENTS.md](AGENTS.md)（AI が作業するときも人が作業するときも、最初に読む）
- 作業は Issue（作業票）ごとにブランチを作り、PR で入れる
- テストの見本と期待値は [tests/fixtures/README.md](tests/fixtures/README.md)

## テストの実行
初回だけ `npm install` と `npx playwright install chromium` を実行し、その後は `npm test` で解析・画面テストがまとめて動きます（Node 20 以上）。

## PRレビュー（tools/review_pr.py）

PRの差分を、書き手とは別の会社のGemini（agy）に自動で読ませ、不具合・AGENTS.md違反・テストの甘さを見つける道具です（Issue #7）。

### 使い方

```
python tools/review_pr.py <PR番号> [--model <モデル名>] [--post]
```

1. `gh` でPRの題名・本文・差分を取り、本文が「#番号」で参照するIssueの本文も取ります
2. 依頼票（AGENTS.md全文・PR本文・参照Issue・差分）をagyに画面なしで1回だけ渡してレビューさせます
3. 差分が2,000行を超えるときはagyを呼ばずに理由を表示して止まります
4. 結果は短い日本語の要約で画面に出ます。`--post` を付けたときだけ、同じ要約をPRにコメントします
5. agyの返答が決めた形のJSONでないときは、生の返答を `logs/` に保存して終了コード1で終わります。使用量の欄があれば `logs/agy_usage.csv`（BOM付きUTF-8）に1行追記します

`logs/` は `.gitignore` で除外しています。テストは `tests/test_review_pr.py`（ghとagyを偽物に差し替え、本物のagyは呼びません）です。
