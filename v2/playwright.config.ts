import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  use: { baseURL: 'http://localhost:4321', viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] },
  webServer: { command: 'pnpm dev', url: 'http://localhost:4321', reuseExistingServer: true },
});
