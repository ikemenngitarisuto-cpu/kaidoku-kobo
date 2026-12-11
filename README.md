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
