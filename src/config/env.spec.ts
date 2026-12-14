import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { envSchema, validateEnv } from './env.js';

const valid = {
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL: 'postgres://user:pass@localhost:5432/db',
  JWT_SECRET: 'x'.repeat(32),
  JOBS_ENABLED: 'true',
  EMBEDDING_PROVIDER: 'fake',
};
// In `.env.example` for the tests and docker compose; the app reads none.
const toolingOnly = [
  'TEST_DATABASE_ADMIN_URL',
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
  'POSTGRES_DB',
  'MINIO_ROOT_USER',
  'MINIO_ROOT_PASSWORD',
];
const example = parseEnv(readFileSync('.env.example', 'utf8'));

describe('validateEnv', () => {
  it('returns typed values', () => {
    expect(validateEnv(valid)).toEqual({
      ...valid,
      PORT: 3000,
      TRUST_PROXY_HOPS: 0,
      APPLE_BUNDLE_ID: 'com.menty.app',
      JOBS_ENABLED: true,
      SMTP_PORT: 587,
      SMTP_SECURE: false,
      YOUTUBE_DAILY_UNITS: 9000,
      TOPIC_LINK_THRESHOLD: 0.82,
      GENERAL_NEWS_TOPIC_THRESHOLD: 0.86,
    });
  });

  it('reads TRUST_PROXY_HOPS as a number', () => {
    const env = validateEnv({ ...valid, TRUST_PROXY_HOPS: '2' });
    expect(env.TRUST_PROXY_HOPS).toBe(2);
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
    ['DATABASE_URL', 'localhost'],
    ['DATABASE_URL', 'mysql://localhost/db'],
    ['JWT_SECRET', 'x'.repeat(31)],
    ['TRUST_PROXY_HOPS', ''],
    ['TRUST_PROXY_HOPS', '-1'],
    ['TRUST_PROXY_HOPS', '1.5'],
    ['TRUST_PROXY_HOPS', 'true'],
    ['SMTP_PORT', ''],
    ['SMTP_SECURE', 'yes'],
    ['JOBS_ENABLED', 'yes'],
    ['JOBS_ENABLED', ''],
    ['YOUTUBE_DAILY_UNITS', ''],
    ['YOUTUBE_DAILY_UNITS', '-5'],
    ['GENERAL_NEWS_TOPIC_THRESHOLD', '1.1'],
    ['GENERAL_NEWS_TOPIC_THRESHOLD', '-0.1'],
  ])('names %s when it is %o', (name, value) => {
    expect(() => validateEnv({ ...valid, [name]: value })).toThrow(`${name}:`);
  });

  it('is satisfied by .env.example, which lists every variable', () => {
    expect(Object.keys(example).sort()).toEqual(
      [...Object.keys(envSchema.shape), ...toolingOnly].sort(),
    );
    expect(() => validateEnv(example)).not.toThrow();
  });
});
