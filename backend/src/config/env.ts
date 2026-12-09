import dotenv from 'dotenv';
import { z } from 'zod';
import { STRATEGIES } from './constants';

dotenv.config();

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);

/**
 * Validated environment configuration. Fails fast at boot when a value is
 * missing or malformed, instead of failing later on the first request.
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    CORS_ORIGIN: z.string().default('http://localhost:5173'),

    DATABASE_URL: z.preprocess(emptyToUndefined, z.url().optional()),
    DB_HOST: z.string().default('localhost'),
    DB_PORT: z.coerce.number().int().positive().default(5432),
    DB_USERNAME: z.string().default('postgres'),
    DB_PASSWORD: z.string().default('postgres'),
    DB_NAME: z.string().default('syncguard'),
    /** false (local), true (TLS with certificate check, e.g. Neon), no-verify (TLS, self-signed certs). */
    DB_SSL: z.enum(['false', 'true', 'no-verify']).default('false'),
    /** Number of reverse proxies in front of the app (Render, Railway: 1). Needed for correct client IPs. */
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),

    DEFAULT_STRATEGY: z.enum(STRATEGIES).default('FIELD_MERGE_LWW'),
    ADMIN_TOKEN: z.preprocess(emptyToUndefined, z.string().min(8).optional()),

    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(1000),
    MAX_JSON_BODY_SIZE: z.string().default('256kb'),
    MAX_OPERATIONS_PER_PUSH: z.coerce.number().int().positive().default(100),
    MAX_PULL_LIMIT: z.coerce.number().int().positive().default(500),
  })
  .strip();

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:', z.flattenError(parsed.error).fieldErrors);
  throw new Error('Invalid environment configuration');
}

export const env = parsed.data;
export type Env = typeof env;
