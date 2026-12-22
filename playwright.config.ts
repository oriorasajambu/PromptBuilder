import { defineConfig, devices } from '@playwright/test';

// Needs `npm run build` and `npm run build:demo` first, plus a running database.
const E2E_DATABASE_URL = 'mysql://promptbuilder:promptbuilder@127.0.0.1:3307/promptbuilder_e2e_test';

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'on-first-retry' },
  projects: [
    { name: 'http', testIgnore: ['**/phone.spec.ts', '**/demo.spec.ts'], use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:4180/' } },
    { name: 'http-phone', testMatch: '**/phone.spec.ts', use: { ...devices['Pixel 7'], baseURL: 'http://127.0.0.1:4180/' } },
    { name: 'demo', testMatch: '**/demo.spec.ts', use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:4181/PromptBuilder/' } },
    { name: 'demo-phone', testMatch: '**/demo.spec.ts', use: { ...devices['Pixel 7'], baseURL: 'http://127.0.0.1:4181/PromptBuilder/' } },
  ],
  webServer: [
    // The deployment of the demo tests only the demo, without a database.
    ...(process.env.DEMO_ONLY
      ? []
      : [
          {
            command: 'npx tsx tests/support/e2e-reset.ts && node dist/server/index.js',
            env: { PORT: '4180', APP_URL: 'http://127.0.0.1:4180', DATABASE_URL: E2E_DATABASE_URL, UPLOAD_DIR: 'test-results/uploads' },
            url: 'http://127.0.0.1:4180/api/health',
            reuseExistingServer: false,
          },
        ]),
    {
      command: 'npx tsx tests/support/pages-server.ts',
      url: 'http://127.0.0.1:4181/PromptBuilder/',
      reuseExistingServer: false,
    },
  ],
});
