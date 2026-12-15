import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 20_000,
    maxWorkers: 4,
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/**']
  }
});
