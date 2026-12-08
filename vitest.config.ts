import { defineConfig } from 'vitest/config';

/** Unit tests: `*.spec.ts` next to the code, nothing running. */
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    globals: true,
  },
});
