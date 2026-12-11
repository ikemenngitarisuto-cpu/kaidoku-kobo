// 画面テスト T20〜T34（Issue #2）。Playwright（Chromium）で file:// の本体を開く。
// 期待値は tests/fixtures/README.md（1. 解析 / 2. 要約コピー）が正本。
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { fixturesDir, htmlPath } from './helpers/load-core.mjs';

const APP_URL = pathToFileURL(htmlPath).href;
const POS = '1girl, 夕焼けの教室, (blue ribbon:1.2), smile BREAK window light, <lora:sample_v2:0.8>';
const NEG = 'lowres, bad hands';

// fixtures README 2.「要約をコピー」の期待値（改行も含めて完全一致）
const EXP_SUMMARY_API = [
  'Positive:', POS, '',
  'Negative:', NEG, '',
  'シード: 123456789, ステップ: 28, CFG: 4.5, サンプラー: euler_ancestral, スケジューラ: normal, デノイズ: 1, 幅: 832, 高さ: 1216, バッチ数: 1', '',
  'チェックポイント: animaModel_v10.safetensors', '',
  'LoRA: sample_v2.safetensors (0.8 / 0.6), sample_v2 (0.8)',
].join('\n');
const EXP_SUMMARY_A1111 = [
  'Positive:', 'masterpiece, 1girl, 白いワンピース', '',
  'Negative:', 'worst quality, bad anatomy', '',
  'Steps: 20, Sampler: Euler a, CFG scale: 7, Seed: 42, Size: 512x768',
].join('\n');

async function openApp(page) {
  await page.goto(APP_URL);
}

// 見本を #fi に入れて件数が期待どおりになるまで待つ（expectedTotal 省略時は今回入れた件数＝新規ページ前提）
async function addFiles(page, names, expectedTotal) {
  await page.locator('#fi').setInputFiles(names.map((n) => path.join(fixturesDir, n)));
  await expect(page.locator('#cnt')).toHaveText(`${expectedTotal ?? names.length} 件`);
}

async function selectItem(page, name) {
  await page.locator('.item').filter({ hasText: name }).first().click();
  await expect(page.locator('.top h2')).toHaveText(name);
}

test('T20 開いた直後：タイトル「解読工房」、ファビコン、件数「0 件」、案内文が出る', async ({ page }) => {
  await openApp(page);
  await expect(page).toHaveTitle('解読工房');
  const favicon = await page.evaluate(() => document.querySelector('link[rel="icon"]')?.getAttribute('href') ?? '');
  expect(favicon).toMatch(/^data:image\/png;base64,/);
  await expect(page.locator('#cnt')).toHaveText('0 件');
  await expect(page.locator('.empty')).toContainText('ComfyUI で保存した画像を左にドロップしてください。');
  await expect(page.locator('.item')).toHaveCount(0);
});

test('T21 12個の見本を一度に入れる：件数「12 件」、バッジが fixtures の表どおり', async ({ page }) => {
  await openApp(page);
  // fixtures README 1. の表の順（source → バッジ）
  const expected = [
    ['comfy_api.png', 'ComfyUI'],
    ['comfy_itxt.png', 'ComfyUI'],
    ['comfy_ztxt.png', 'ComfyUI'],
    ['comfy_exif.webp', 'ComfyUI'],
    ['api_prompt.json', 'ComfyUI'],
    ['comfy_2pass.png', 'ComfyUI'],
    ['comfy_nan.png', 'ComfyUI'],
    ['wf_only.png', 'workflowのみ'],
    ['workflow.json', 'workflowのみ'],
    ['a1111.png', 'A1111系'],
    ['no_meta.png', 'メタデータなし'],
    ['broken.png', 'メタデータなし'],
  ];
  await addFiles(page, expected.map(([name]) => name));
  await expect(page.locator('.item')).toHaveCount(12);
  for (const [name, badge] of expected) {
    const item = page.locator('.item').filter({ hasText: name }).first();
    await expect(item.locator('.nm')).toHaveText(name);
    await expect(item.locator('.badge')).toHaveText(badge);
  }
});

test('T22 comfy_api.png を選ぶ：タブ「全テキストノード (3)」、POS・NEG のカード、シード等のチップ', async ({ page }) => {
  await openApp(page);
  await addFiles(page, ['comfy_api.png']);
  await expect(page.locator('[data-tab="all"]')).toHaveText('全テキストノード (3)');
  await expect(page.locator('.sec.pos pre')).toHaveText(POS);
  await expect(page.locator('.sec.neg pre')).toHaveText(NEG);
  await expect(page.locator('.chip').allInnerTexts()).resolves.toEqual([
    'シード123456789', 'ステップ28', 'CFG4.5',
    'サンプラーeuler_ancestral', 'スケジューラnormal', 'デノイズ1',
  ]);
});

test('T23 強調表示：オンで .w / .l / .bk が囲み、チェックを外すと消える', async ({ page }) => {
  await openApp(page);
  await addFiles(page, ['comfy_api.png']);
  await expect(page.locator('#hl')).toBeChecked();
  await expect(page.locator('.sec.pos pre span.w')).toHaveText('(blue ribbon:1.2)');
  await expect(page.locator('.sec.pos pre span.l')).toHaveText('<lora:sample_v2:0.8>');
  await expect(page.locator('.sec.pos pre span.bk')).toHaveText('BREAK');
  await page.locator('#hl').uncheck();
  await expect(page.locator('.sec.pos pre span.w')).toHaveCount(0);
  await expect(page.locator('.sec.pos pre span.l')).toHaveCount(0);
  await expect(page.locator('.sec.pos pre span.bk')).toHaveCount(0);
  await expect(page.locator('.sec.pos pre')).toHaveText(POS);
});

test('T24 「要約をコピー」：クリップボードが fixtures README 2. と完全一致（comfy_api / a1111）、トーストが出る', async ({ page }) => {
  await openApp(page);
  await addFiles(page, ['comfy_api.png']);
  // アプリが clipboard へ渡した文字列も記録し、実クリップボード読み戻しと両方確かめる
  await page.evaluate(() => {
    window.__copied = null;
    const orig = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = async (t) => { window.__copied = t; return orig(t); };
  });
  await page.locator('#cpall').click();
  await expect(page.locator('#toast')).toHaveText('コピーしました');
  await expect(page.locator('#toast')).toHaveClass(/on/);
  expect(await page.evaluate(() => window.__copied)).toBe(EXP_SUMMARY_API);
  const readback = await page.evaluate(() => navigator.clipboard.readText());
  // Windows のクリップボードは改行を CRLF に正規化するため、読み戻し側は LF に戻して比べる
  expect(readback.replace(/\r\n/g, '\n')).toBe(EXP_SUMMARY_API);

  await addFiles(page, ['a1111.png'], 2);
  await selectItem(page, 'a1111.png');
  await page.evaluate(() => { window.__copied = null; });
  await page.locator('#cpall').click();
  await expect(page.locator('#toast')).toHaveText('コピーしました');
  expect(await page.evaluate(() => window.__copied)).toBe(EXP_SUMMARY_A1111);
  const readback2 = await page.evaluate(() => navigator.clipboard.readText());
  expect(readback2.replace(/\r\n/g, '\n')).toBe(EXP_SUMMARY_A1111);
});

test('T25 タブ「設定・モデル」：生成設定・モデル・LoRA の表が期待値どおり', async ({ page }) => {
  await openApp(page);
  await addFiles(page, ['comfy_api.png']);
  await page.locator('[data-tab="set"]').click();
  const sec = (title) => page.locator('.sec').filter({ has: page.locator(`h3:text-is("${title}")`) }).first();
  const rows = (title) => sec(title).evaluate((el) =>
    [...el.querySelectorAll('tr')].map((tr) => ({
      label: tr.querySelector('th')?.textContent,
      value: tr.querySelector('td.v')?.textContent,
      src: tr.querySelector('td.src')?.textContent,
    })));

  expect(await rows('生成設定')).toEqual([
    { label: 'シード', value: '123456789', src: 'KSampler' },
    { label: 'ステップ', value: '28', src: 'KSampler' },
    { label: 'CFG', value: '4.5', src: 'KSampler' },
    { label: 'サンプラー', value: 'euler_ancestral', src: 'KSampler' },
    { label: 'スケジューラ', value: 'normal', src: 'KSampler' },
    { label: 'デノイズ', value: '1', src: 'KSampler' },
    { label: '幅', value: '832', src: 'Empty Latent Image' },
    { label: '高さ', value: '1216', src: 'Empty Latent Image' },
    { label: 'バッチ数', value: '1', src: 'Empty Latent Image' },
  ]);
  expect(await rows('モデル')).toEqual([
    { label: 'チェックポイント', value: 'animaModel_v10.safetensors', src: 'Load Checkpoint' },
  ]);
  const loraRows = await sec('LoRA').evaluate((el) =>
    [...el.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent)));
  expect(loraRows).toEqual([
    ['sample_v2.safetensors', '0.8 / 0.6', 'Load LoRA'],
    ['sample_v2', '0.8', 'Positive(タグ)'],
  ]);
});

test('T26 タブ「生データ」：select に prompt と workflow、textarea に整形済みJSONが入る', async ({ page }) => {
  await openApp(page);
  await addFiles(page, ['comfy_api.png']);
  await page.locator('[data-tab="raw"]').click();
  await expect(page.locator('#rawk option').allInnerTexts()).resolves.toEqual(['prompt', 'workflow']);

  const promptText = await page.locator('#raw').inputValue();
  expect(promptText.startsWith('{\n  "')).toBe(true); // 整形済み（2スペース字下げ）
  const fixturePrompt = JSON.parse(await readFile(path.join(fixturesDir, 'api_prompt.json'), 'utf8'));
  expect(JSON.parse(promptText)).toEqual(fixturePrompt);

  await page.locator('#rawk').selectOption('workflow');
  const wfText = await page.locator('#raw').inputValue();
  const wf = JSON.parse(wfText);
  expect(Array.isArray(wf.nodes)).toBe(true);
  expect(wf.nodes).toHaveLength(6);
});

test('T27 「prompt を保存 (.json)」で comfy_api_prompt.json、「workflow を保存 (.json)」も同様にダウンロードされる', async ({ page }) => {
  await openApp(page);
  await addFiles(page, ['comfy_api.png']);

  const [dlPrompt] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#dlp').click(),
  ]);
  expect(dlPrompt.suggestedFilename()).toBe('comfy_api_prompt.json');
  const promptSaved = JSON.parse(await readFile(await dlPrompt.path(), 'utf8'));
  const fixturePrompt = JSON.parse(await readFile(path.join(fixturesDir, 'api_prompt.json'), 'utf8'));
  expect(promptSaved).toEqual(fixturePrompt);

  const [dlWf] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#dlw').click(),
  ]);
  expect(dlWf.suggestedFilename()).toBe('comfy_api_workflow.json');
  const wfSaved = JSON.parse(await readFile(await dlWf.path(), 'utf8'));
  expect(Array.isArray(wfSaved.nodes)).toBe(true);
  expect(wfSaved.nodes).toHaveLength(6);
});

test('T28 no_meta.png を選ぶ：注意が出て「要約をコピー」ボタンは出ない', async ({ page }) => {
  await openApp(page);
  await addFiles(page, ['no_meta.png']);
  const note = await page.locator('.note.warn').textContent();
  expect(note.startsWith('この画像には読み取れる生成メタデータがありません。')).toBe(true);
  await expect(page.locator('#cpall')).toHaveCount(0);
});

test('T29 wf_only.png を選ぶ：workflow から推定している注意が出る', async ({ page }) => {
  await openApp(page);
  await addFiles(page, ['wf_only.png']);
  const note = await page.locator('.note').first().textContent();
  expect(note.startsWith('※ API形式の prompt が無かったため、workflow から推定しています')).toBe(true);
});

test('T30 comfy_2pass.png を選ぶ：「パス 1:」「パス 2:」の枠が2つ出る', async ({ page }) => {
  await openApp(page);
  await addFiles(page, ['comfy_2pass.png']);
  await expect(page.locator('.grp')).toHaveCount(2);
  await expect(page.locator('.grp .gt').allInnerTexts()).resolves.toEqual([
    'パス 1:Base / Refine',
    'パス 2:Hires',
  ]);
  await expect(page.locator('.grp').first().locator('.sec.pos pre')).toHaveText('pass one prompt');
  await expect(page.locator('.grp').nth(1).locator('.sec.pos pre')).toHaveText('hires detail prompt');
});

test('T31 ↓キーで次・↑キーで前へ選択が移る。端では止まる', async ({ page }) => {
  await openApp(page);
  await addFiles(page, ['comfy_api.png', 'a1111.png', 'no_meta.png']);
  await expect(page.locator('.top h2')).toHaveText('comfy_api.png');
  // 入力欄（#fi / #hl）にフォーカスがあるとキーが無視される仕様のため、見出しを押して外す
  await page.locator('header h1').click();

  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.top h2')).toHaveText('a1111.png');
  await expect(page.locator('.item.sel')).toHaveAttribute('data-i', '1');

  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.top h2')).toHaveText('no_meta.png');
  await expect(page.locator('.item.sel')).toHaveAttribute('data-i', '2');

  await page.keyboard.press('ArrowDown'); // 端では止まる
  await expect(page.locator('.top h2')).toHaveText('no_meta.png');

  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.top h2')).toHaveText('a1111.png');

  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.top h2')).toHaveText('comfy_api.png');

  await page.keyboard.press('ArrowUp'); // 端では止まる
  await expect(page.locator('.top h2')).toHaveText('comfy_api.png');
  await expect(page.locator('.item.sel')).toHaveAttribute('data-i', '0');
});

test('T32 プレビュー画像をクリックで拡大表示し、拡大画像をクリックで閉じる（Escでも閉じる）', async ({ page }) => {
  await openApp(page);
  await addFiles(page, ['comfy_api.png']);
  await expect(page.locator('#zoom')).toBeHidden();

  await page.locator('#pv').click();
  await expect(page.locator('#zoom')).toBeVisible();

  await page.locator('#zoom').click(); // Escだけに頼らず閉じられる
  await expect(page.locator('#zoom')).toBeHidden();

  await page.locator('#pv').click();
  await expect(page.locator('#zoom')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#zoom')).toBeHidden();
});

test('T33 「全部消す」：件数「0 件」、一覧が空になる', async ({ page }) => {
  await openApp(page);
  await addFiles(page, ['comfy_api.png', 'a1111.png']);
  await page.locator('#clr').click();
  await expect(page.locator('#cnt')).toHaveText('0 件');
  await expect(page.locator('.item')).toHaveCount(0);
});

test('T34 Ctrl+V 貼り付け（合成 paste イベント）：comfy_api.png が「貼り付け画像」として増え ComfyUI バッジが付く', async ({ page }) => {
  await openApp(page);
  // Playwright からOSクリップボードへファイルは入れられないため、paste イベントを合成して確かめる（名前なしFile＝貼り付け画像になる）
  const b64 = (await readFile(path.join(fixturesDir, 'comfy_api.png'))).toString('base64');
  await page.evaluate(async (b64s) => {
    const bin = atob(b64s);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], '', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, b64);
  await expect(page.locator('#cnt')).toHaveText('1 件');
  await expect(page.locator('.item .nm')).toHaveText('貼り付け画像');
  await expect(page.locator('.item .badge')).toHaveText('ComfyUI');
});
