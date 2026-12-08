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
};
