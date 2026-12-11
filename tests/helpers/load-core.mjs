// 解読工房.html の <script id="core"> を取り出して Node で使うための読み込み役。
// 本体HTMLは変更しない。期待値は tests/fixtures/README.md のものを使う。
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)); // tests/helpers
export const rootDir = path.resolve(here, '..', '..'); // kaidoku-kobo/
export const fixturesDir = path.join(rootDir, 'tests', 'fixtures');
export const htmlPath = path.join(rootDir, '解読工房.html');

let cached = null;

export async function loadCore() {
  if (cached) return cached;
  const html = await readFile(htmlPath, 'utf8');
  const m = html.match(/<script id="core">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('<script id="core"> が見つかりません');
  // core は DOM 非依存で readMeta / analyze を定義する。関数スコープで評価して取り出す。
  const factory = new Function(`${m[1]}\nreturn { readMeta, analyze };`);
  cached = factory();
  return cached;
}

export async function readFixtureBytes(name) {
  const buf = await readFile(path.join(fixturesDir, name));
  return new Uint8Array(buf);
}

export async function analyzeFixture(name) {
  const core = await loadCore();
  const bytes = await readFixtureBytes(name);
  const meta = await core.readMeta(name, bytes);
  const res = core.analyze(meta);
  return { meta, res };
}
