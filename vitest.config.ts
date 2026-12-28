import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'], testTimeout: 20000,
    coverage: {
      include: ['src/shared/**/*.ts', 'src/main/**/*.ts'],
      reporter: ['text-summary', 'json-summary'], reportsDirectory: 'test-results/coverage',
      // What must not be lost. The pages have their own tests in tests/screens, and the 3D world is covered by the app checks in tests/app.
      thresholds: { lines: 95, branches: 80 },
    },
  },
});
