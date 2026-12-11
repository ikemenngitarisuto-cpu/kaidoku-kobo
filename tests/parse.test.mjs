// 解析テスト T1〜T12（Issue #2）。期待値は tests/fixtures/README.md の 1. が正本。
// 実行: node --test tests/parse.test.mjs （npm test からも呼ばれる）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeFixture, loadCore, readFixtureBytes } from './helpers/load-core.mjs';

const POS = '1girl, 夕焼けの教室, (blue ribbon:1.2), smile BREAK window light, <lora:sample_v2:0.8>';
const NEG = 'lowres, bad hands';

// 基本形A（fixtures README 1.A）の期待値
const EXP_GROUPS_A = [{
  titles: ['KSampler'],
  pos: [{ id: '6', title: 'Positive', cls: 'CLIPTextEncode', key: 'text', text: POS }],
  neg: [{ id: '7', title: 'Negative', cls: 'CLIPTextEncode', key: 'text', text: NEG }],
  paramsList: [{
    seed: 123456789, steps: 28, cfg: 4.5,
    sampler_name: 'euler_ancestral', scheduler: 'normal', denoise: 1,
  }],
}];
const EXP_ALLTEXTS_A = [
  { id: '6', title: 'Positive', cls: 'CLIPTextEncode', key: 'text', text: POS },
  { id: '7', title: 'Negative', cls: 'CLIPTextEncode', key: 'text', text: NEG },
  { id: '20', title: 'メモ', cls: 'PrimitiveStringMultiline', key: 'value', text: 'メモ：衣装B' },
];
const EXP_SETTINGS_A = [
  { label: 'シード', value: '123456789', src: ['KSampler'] },
  { label: 'ステップ', value: '28', src: ['KSampler'] },
  { label: 'CFG', value: '4.5', src: ['KSampler'] },
  { label: 'サンプラー', value: 'euler_ancestral', src: ['KSampler'] },
  { label: 'スケジューラ', value: 'normal', src: ['KSampler'] },
  { label: 'デノイズ', value: '1', src: ['KSampler'] },
  { label: '幅', value: '832', src: ['Empty Latent Image'] },
  { label: '高さ', value: '1216', src: ['Empty Latent Image'] },
  { label: 'バッチ数', value: '1', src: ['Empty Latent Image'] },
];
const EXP_MODELS_A = [
  { label: 'チェックポイント', value: 'animaModel_v10.safetensors', src: ['Load Checkpoint'] },
];
const EXP_LORAS_A = [
  { name: 'sample_v2.safetensors', str: '0.8 / 0.6', src: 'Load LoRA' },
  { name: 'sample_v2', str: '0.8', src: 'Positive(タグ)' },
];

// analyze 結果のうち比較対象（meta は容器ごとに違うので除く）
const pick = (res) => ({
  groups: res.groups, allTexts: res.allTexts,
  settings: res.settings, models: res.models, loras: res.loras,
});
const metaKeys = (meta) => Object.keys(meta).filter((k) => !k.startsWith('__')).sort();

test('T1 comfy_api.png: source=api・64×96・prompt/workflow・基本形Aに完全一致', async () => {
  const { meta, res } = await analyzeFixture('comfy_api.png');
  assert.equal(res.source, 'api');
  assert.equal(meta.__w, 64);
  assert.equal(meta.__h, 96);
  assert.deepEqual(metaKeys(meta), ['prompt', 'workflow']);
  assert.deepEqual(pick(res), {
    groups: EXP_GROUPS_A, allTexts: EXP_ALLTEXTS_A,
    settings: EXP_SETTINGS_A, models: EXP_MODELS_A, loras: EXP_LORAS_A,
  });
  assert.equal(res.a1111, null);
});

test('T2 comfy_itxt.png（iTXt圧縮）: groups・allTexts・settings・models・loras が T1 と同じ', async () => {
  const base = (await analyzeFixture('comfy_api.png')).res;
  const { res } = await analyzeFixture('comfy_itxt.png');
  assert.equal(res.source, 'api');
  assert.deepEqual(pick(res), pick(base));
});

test('T3 comfy_ztxt.png（zTXt）: groups・allTexts・settings・models・loras が T1 と同じ', async () => {
  const base = (await analyzeFixture('comfy_api.png')).res;
  const { res } = await analyzeFixture('comfy_ztxt.png');
  assert.equal(res.source, 'api');
  assert.deepEqual(pick(res), pick(base));
});

test('T4 comfy_exif.webp（EXIF内の prompt:{…}）: T1 と同じ（縦横は無い）', async () => {
  const base = (await analyzeFixture('comfy_api.png')).res;
  const { meta, res } = await analyzeFixture('comfy_exif.webp');
  assert.equal(res.source, 'api');
  assert.equal(meta.__w, undefined);
  assert.equal(meta.__h, undefined);
  assert.deepEqual(metaKeys(meta), ['prompt', 'workflow']);
  assert.deepEqual(pick(res), pick(base));
});

test('T5 api_prompt.json: groups・allTexts・settings・models・loras が T1 と同じ', async () => {
  const base = (await analyzeFixture('comfy_api.png')).res;
  const { meta, res } = await analyzeFixture('api_prompt.json');
  assert.equal(res.source, 'api');
  assert.deepEqual(metaKeys(meta), ['prompt']);
  assert.deepEqual(pick(res), pick(base));
});

test('T6 comfy_2pass.png: groups 2つ（Base / Refine と Hires）、paramsList の件数と値が一致', async () => {
  const { res } = await analyzeFixture('comfy_2pass.png');
  assert.equal(res.source, 'api');
  assert.equal(res.groups.length, 2);

  const [g1, g2] = res.groups;
  assert.deepEqual(g1.titles, ['Base', 'Refine']);
  assert.deepEqual(g1.pos.map((t) => t.text), ['pass one prompt']);
  assert.deepEqual(g1.neg.map((t) => t.text), ['shared negative']);
  assert.deepEqual(g1.paramsList, [
    { seed: 1, steps: 20, cfg: 5, sampler_name: 'euler', scheduler: 'normal', denoise: 1 },
    { seed: 2, steps: 10, cfg: 5, sampler_name: 'euler', scheduler: 'normal', denoise: 0.5 },
  ]);

  assert.deepEqual(g2.titles, ['Hires']);
  assert.deepEqual(g2.pos.map((t) => t.text), ['hires detail prompt']);
  assert.deepEqual(g2.neg.map((t) => t.text), ['shared negative']);
  assert.deepEqual(g2.paramsList, [
    { seed: 3, steps: 12, cfg: 4, sampler_name: 'euler', scheduler: 'karras', denoise: 0.35 },
  ]);

  // fixtures README 1.B: allTexts は3件、settings は17件、loras は0件
  assert.equal(res.allTexts.length, 3);
  assert.deepEqual(res.allTexts.map((t) => [t.id, t.title, t.text]), [
    ['6', 'Pos A', 'pass one prompt'],
    ['7', 'Neg', 'shared negative'],
    ['26', 'Pos B', 'hires detail prompt'],
  ]);
  assert.equal(res.settings.length, 17);
  assert.equal(res.loras.length, 0);
});

test('T7 comfy_nan.png: NaN でも落ちず、denoise と デノイズ が無い', async () => {
  const { res } = await analyzeFixture('comfy_nan.png');
  assert.equal(res.source, 'api');
  assert.equal(res.groups.length, 1);
  const params = res.groups[0].paramsList[0];
  assert.equal('denoise' in params, false);
  assert.deepEqual(params, {
    seed: 123456789, steps: 28, cfg: 4.5,
    sampler_name: 'euler_ancestral', scheduler: 'normal',
  });
  const labels = res.settings.map((s) => s.label);
  for (const absent of ['デノイズ', '幅', '高さ', 'バッチ数']) {
    assert.equal(labels.includes(absent), false, `settings に ${absent} があってはいけない`);
  }
  // fixtures README 1.C: allTexts 2件、loras 2件
  assert.equal(res.allTexts.length, 2);
  assert.deepEqual(res.loras, EXP_LORAS_A);
});

test('T8 wf_only.png / workflow.json: source=wf、ミュートしたノードの文字が出ない、幅768・高さ1024・バッチ数2', async () => {
  const results = [];
  for (const name of ['wf_only.png', 'workflow.json']) {
    const { res } = await analyzeFixture(name);
    results.push(res);
    assert.equal(res.source, 'wf', name);
    assert.equal(res.groups.length, 1, name);
    assert.deepEqual(res.groups[0].pos.map((t) => t.text), ['workflow only positive, 図書室'], name);
    assert.deepEqual(res.groups[0].neg.map((t) => t.text), ['workflow only negative'], name);
    assert.deepEqual(res.groups[0].paramsList, [{
      seed: 987654321, steps: 20, cfg: 6,
      sampler_name: 'dpmpp_2m', scheduler: 'karras', denoise: 1,
    }], name);
    assert.equal(res.allTexts.length, 2, name);
    const joined = JSON.stringify({ g: res.groups, a: res.allTexts });
    assert.equal(joined.includes('muted text should not appear'), false, name);
    const byLabel = Object.fromEntries(res.settings.map((s) => [s.label, s.value]));
    assert.equal(byLabel['幅'], '768', name);
    assert.equal(byLabel['高さ'], '1024', name);
    assert.equal(byLabel['バッチ数'], '2', name);
    assert.deepEqual(res.models, [{
      label: 'チェックポイント', value: 'wfModel_v2.safetensors', src: ['CheckpointLoaderSimple'],
    }], name);
  }
  // 2ファイルの解析結果は同じになる（fixtures README 1.D）
  assert.deepEqual(pick(results[1]), pick(results[0]));
});

test('T9 a1111.png: source=a1、pos・neg・params が一致', async () => {
  const { res } = await analyzeFixture('a1111.png');
  assert.equal(res.source, 'a1');
  assert.deepEqual(
    { pos: res.a1111.pos, neg: res.a1111.neg, params: res.a1111.params },
    {
      pos: 'masterpiece, 1girl, 白いワンピース',
      neg: 'worst quality, bad anatomy',
      params: 'Steps: 20, Sampler: Euler a, CFG scale: 7, Seed: 42, Size: 512x768',
    },
  );
  assert.deepEqual(pick(res), { groups: [], allTexts: [], settings: [], models: [], loras: [] });
});

test('T10 no_meta.png: source=none、16×16', async () => {
  const { meta, res } = await analyzeFixture('no_meta.png');
  assert.equal(res.source, 'none');
  assert.equal(meta.__w, 16);
  assert.equal(meta.__h, 16);
  assert.deepEqual(metaKeys(meta), []);
  assert.deepEqual(pick(res), { groups: [], allTexts: [], settings: [], models: [], loras: [] });
  assert.equal(res.a1111, null);
});

test('T11 broken.png: source=none、例外を出さない', async () => {
  const core = await loadCore();
  const bytes = await readFixtureBytes('broken.png');
  const meta = await core.readMeta('broken.png', bytes); // 例外なし
  const res = core.analyze(meta); // 例外なし
  assert.equal(res.source, 'none');
  assert.equal(meta.__w, 16);
  assert.equal(meta.__h, 16);
  assert.equal(meta.prompt, '{not json');
});

test('T12 プロンプト内の <lora:sample_v2:0.8> が loras に「sample_v2 / 0.8 / Positive(タグ)」として出る', async () => {
  const { res } = await analyzeFixture('comfy_api.png');
  assert.deepEqual(res.loras[1], { name: 'sample_v2', str: '0.8', src: 'Positive(タグ)' });
  assert.ok(res.loras.some((l) => l.name === 'sample_v2' && l.str === '0.8' && l.src === 'Positive(タグ)'));
});
