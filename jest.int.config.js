import unit from './jest.config.js';

/**
 * Integration tests: `*.int-spec.ts` under `test/int/`.
 *
 * @type {import('jest').Config}
 */
export default {
  ...unit,
  roots: ['<rootDir>/test/int'],
  testRegex: '\\.int-spec\\.ts$',
  // A database per run: created and migrated before, dropped after.
  globalSetup: '<rootDir>/test/int/setup.ts',
  globalTeardown: '<rootDir>/test/int/teardown.ts',
};
