# 見本ファイルと期待値（Claude が用意。変えないこと）

10/10版の解読工房で実際に読ませて確かめた値です。
「今の動きを固定するテスト」（作業票001）は、この値と一致することを確かめます。
見本の作り直しは `python tools/make_fixtures.py tests/fixtures`（Python 3 と Pillow が必要）。ふだんは作り直さないこと。

共通の文字列
- POS = `1girl, 夕焼けの教室, (blue ribbon:1.2), smile BREAK window light, <lora:sample_v2:0.8>`
- NEG = `lowres, bad hands`

## 1. 解析（readMeta → analyze）の期待値

| ファイル | source | 縦横 | 埋め込みキー |
|---|---|---|---|
| comfy_api.png | api | 64×96 | prompt, workflow |
| comfy_itxt.png（iTXt圧縮） | api | あり | prompt |
| comfy_ztxt.png（zTXt） | api | あり | prompt |
| comfy_exif.webp（EXIFの "prompt:{…}"） | api | なし | workflow, prompt |
| api_prompt.json | api | なし | prompt |
| comfy_2pass.png | api | 48×48 | prompt |
| comfy_nan.png（denoise が NaN） | api | 32×32 | prompt |
| wf_only.png | wf | 40×30 | workflow |
| workflow.json | wf | なし | workflow |
| a1111.png | a1 | 32×48 | parameters |
| no_meta.png | none | 16×16 | （なし） |
| broken.png（prompt が壊れたJSON） | none | あり | prompt |

### A. 基本形（comfy_api.png / comfy_itxt.png / comfy_ztxt.png / comfy_exif.webp / api_prompt.json）
- groups は1つ。titles = ["KSampler"]
- ポジティブのテキストは POS（1件）、ネガティブは NEG（1件）
- paramsList[0] = seed 123456789, steps 28, cfg 4.5, sampler_name euler_ancestral, scheduler normal, denoise 1
- allTexts は3件：#6 text（POS）、#7 text（NEG）、#20 value（`メモ：衣装B`、タイトル「メモ」）
- settings（この順）：シード=123456789, ステップ=28, CFG=4.5, サンプラー=euler_ancestral, スケジューラ=normal, デノイズ=1, 幅=832, 高さ=1216, バッチ数=1
- models：チェックポイント=animaModel_v10.safetensors
- loras（この順）：
  1. sample_v2.safetensors ／ `0.8 / 0.6` ／ 出どころ「Load LoRA」
  2. sample_v2 ／ `0.8` ／ 出どころ「Positive(タグ)」

### B. comfy_2pass.png（サンプラー3つ）
- groups は2つ
  - 1つ目：titles = ["Base","Refine"]、ポジ `pass one prompt`、ネガ `shared negative`、paramsList は2件（seed 1/steps 20/cfg 5/euler/normal/denoise 1 と seed 2/steps 10/…/denoise 0.5）
  - 2つ目：titles = ["Hires"]、ポジ `hires detail prompt`、ネガ `shared negative`、seed 3/steps 12/cfg 4/euler/karras/denoise 0.35
- allTexts は3件、settings は17件、loras は0件

### C. comfy_nan.png
- source api。paramsList[0] に denoise が無い（NaN は捨てる）
- settings に デノイズ・幅・高さ・バッチ数 が無い。allTexts 2件、loras 2件

### D. wf_only.png / workflow.json（workflow だけ）
- ポジ `workflow only positive, 図書室`、ネガ `workflow only negative`
- paramsList[0] = seed 987654321, steps 20, cfg 6, dpmpp_2m, karras, denoise 1
- allTexts 2件（ミュートしたノード #17 の `muted text should not appear` は出ない）
- settings に 幅=768・高さ=1024・バッチ数=2、models に wfModel_v2.safetensors

### E. a1111.png
- a1111.pos = `masterpiece, 1girl, 白いワンピース`
- a1111.neg = `worst quality, bad anatomy`
- a1111.params = `Steps: 20, Sampler: Euler a, CFG scale: 7, Seed: 42, Size: 512x768`
- groups・allTexts は0件

## 2. 「要約をコピー」の期待値（改行も含めて完全一致）

comfy_api.png:
```
Positive:
1girl, 夕焼けの教室, (blue ribbon:1.2), smile BREAK window light, <lora:sample_v2:0.8>

Negative:
lowres, bad hands

シード: 123456789, ステップ: 28, CFG: 4.5, サンプラー: euler_ancestral, スケジューラ: normal, デノイズ: 1, 幅: 832, 高さ: 1216, バッチ数: 1

チェックポイント: animaModel_v10.safetensors

LoRA: sample_v2.safetensors (0.8 / 0.6), sample_v2 (0.8)
```

a1111.png:
```
Positive:
masterpiece, 1girl, 白いワンピース

Negative:
worst quality, bad anatomy

Steps: 20, Sampler: Euler a, CFG scale: 7, Seed: 42, Size: 512x768
```

comfy_2pass.png の要約は `■ Base / Refine` で始まり、`■ Hires` の段落を含む。
