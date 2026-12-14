import { z } from 'zod';

/** Every environment variable the app reads. Keep `.env.example` in step. */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: z.coerce.number().int().min(1).max(65535),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  JWT_SECRET: z.string().min(32),
  // Digits only: coercion would read an empty value as 0.
  TRUST_PROXY_HOPS: z
    .string()
    .regex(/^\d+$/, 'must be a whole number, 0 or more')
    .default('0')
    .transform(Number),
  // `false`: the app still enqueues jobs but does not process them.
  JOBS_ENABLED: z.enum(['true', 'false']).transform((v) => v === 'true'),
  // `local`: transformers.js runs the model; `fake`: hash vectors, no model.
  EMBEDDING_PROVIDER: z.enum(['local', 'fake']),
  // The audience of Google ID tokens; without it Google sign-in answers 503.
  GOOGLE_WEB_CLIENT_ID: z.string().optional(),
  // The audience of Apple identity tokens.
  APPLE_BUNDLE_ID: z.string().min(1).default('com.menty.app'),
  // The Sign in with Apple key; without all three no code is exchanged.
  APPLE_TEAM_ID: z.string().optional(),
  APPLE_KEY_ID: z.string().optional(),
  APPLE_PRIVATE_KEY: z.string().optional(),
  // The mail server for sign-in codes; without the host and the sender address
  // email sign-in answers 503.
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  // Without a key the YouTube connector makes no request (see .env.example).
  YOUTUBE_API_KEY: z.string().optional(),
  // Digits only; below YouTube's 10,000 free units a day, for headroom.
  YOUTUBE_DAILY_UNITS: z
    .string()
    .regex(/^\d+$/, 'must be a whole number, 0 or more')
    .default('9000')
    .transform(Number),
  // Cosine similarity from which an item is linked to a topic by embedding.
  TOPIC_LINK_THRESHOLD: z.coerce.number().min(0).max(1).default(0.82),
  // With the News drain, a general-feed item needs an embedding link this
  // similar to a followed topic to stay in the feed.
  GENERAL_NEWS_TOPIC_THRESHOLD: z.coerce.number().min(0).max(1).default(0.86),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (result.success) return result.data;

  const problems = result.error.issues.map((issue) => {
    const name = issue.path.join('.');
    return `  ${name}: ${name in config ? issue.message : 'is missing'}`;
  });
  throw new Error(`Invalid environment variables:\n${problems.join('\n')}`);
}
