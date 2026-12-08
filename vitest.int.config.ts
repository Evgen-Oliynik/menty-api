import { defineConfig } from 'vitest/config';

/** Integration tests: `*.int-spec.ts` under `test/int/`. */
export default defineConfig({
  test: {
    include: ['test/int/**/*.int-spec.ts'],
    globals: true,
    // A database per run: created and migrated before, dropped after.
    globalSetup: 'test/int/setup.ts',
    // The files share that database, so they run one at a time.
    fileParallelism: false,
  },
});
