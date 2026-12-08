import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { envSchema, validateEnv } from './env.js';

const valid = { NODE_ENV: 'test', PORT: '3000' };
const example = parseEnv(readFileSync('.env.example', 'utf8'));

describe('validateEnv', () => {
  it('returns typed values', () => {
    expect(validateEnv(valid)).toEqual({ NODE_ENV: 'test', PORT: 3000 });
  });

  it.each(Object.keys(valid))('names %s when it is missing', (name) => {
    const rest = Object.fromEntries(
      Object.entries(valid).filter(([key]) => key !== name),
    );
    expect(() => validateEnv(rest)).toThrow(`${name}: is missing`);
  });

  it.each([
    ['NODE_ENV', 'staging'],
    ['PORT', 'abc'],
    ['PORT', ''],
    ['PORT', '70000'],
  ])('names %s when it is %p', (name, value) => {
    expect(() => validateEnv({ ...valid, [name]: value })).toThrow(`${name}:`);
  });

  it('is satisfied by .env.example, which lists every variable', () => {
    expect(Object.keys(example).sort()).toEqual(
      Object.keys(envSchema.shape).sort(),
    );
    expect(() => validateEnv(example)).not.toThrow();
  });
});
