import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', environment: 'node', include: ['src/**/*.test.ts', 'scripts/**/*.test.ts', 'tests/contract/demo.test.ts'] } },
      { test: { name: 'api', environment: 'node', testTimeout: 20_000, hookTimeout: 60_000, include: ['tests/api/**/*.test.ts', 'tests/contract/http.test.ts'], fileParallelism: false } },
    ],
  },
});
