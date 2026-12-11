// Playwright 設定（Issue #2）。本体は file:// で開くので外部サーバーは使わない。
// 実行: playwright test --config tests/playwright.config.mjs
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'ui.spec.mjs',
  workers: 1,
  fullyParallel: false,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    headless: true,
    // T24（要約コピー）で実クリップボードへ書いて読み戻すために許可する
    permissions: ['clipboard-read', 'clipboard-write'],
    acceptDownloads: true,
    viewport: { width: 1280, height: 800 },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
