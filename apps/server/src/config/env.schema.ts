/**
 * THE ONLY FILE IN apps/server THAT READS `process.env`.
 *
 * CLAUDE.md non-negotiable, enforced mechanically by the ESLint
 * `no-restricted-properties` rule on `process.env` (disabled for src/config only)
 * and by the dependency-cruiser `env-only-in-config` rule. Everything else
 * receives a typed `AppConfig`.
 *
 * The schema mirrors .env.example exactly. The server refuses to boot on a
 * missing or invalid value: a money service that starts with a half-configured
 * provider is worse than one that does not start.
 */
import { z } from 'zod';
import { COMPLIANCE_WINDOW, PAY_IN_PROVIDER_KIND, PAY_OUT_PROVIDER_KIND } from '@corridor/shared';

/** A non-negative integer arriving as a string. */
const intFromEnv = (min: number, max?: number) =>
  z.coerce.number().int().min(min).max(max ?? Number.MAX_SAFE_INTEGER);

/** A BigInt money amount arriving as a decimal string. Never a float. */
const bigintFromEnv = z
  .string()
  .regex(/^\d+$/, 'must be a non-negative integer in minor units')
  .transform((v) => BigInt(v));

const enumFromRecord = <T extends Record<string, string>>(e: T) =>
  z.enum(Object.values(e) as [string, ...string[]]);

const csv = z
  .string()
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  );

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

    // --- Server ------------------------------------------------------------
    PORT: intFromEnv(1, 65535).default(3000),
    API_PREFIX: z.string().default('v1'),
    ADMIN_API_PREFIX: z.string().default('admin/v1'),
    CORS_ALLOWED_ORIGINS: csv.default('http://localhost:5173'),

    // --- Database ----------------------------------------------------------
    DATABASE_URL: z.string().min(1),
    MIGRATION_DATABASE_URL: z.string().min(1),

    // --- Redis -------------------------------------------------------------
    // Two logical databases, so a queue backlog can never evict an idempotency
    // key. See architecture.md storage model.
    REDIS_URL: z.string().min(1),
    REDIS_QUEUE_URL: z.string().min(1),

    // --- Object storage ----------------------------------------------------
    STORAGE_ENDPOINT: z.string().url(),
    STORAGE_REGION: z.string().default('us-east-1'),
    STORAGE_BUCKET: z.string().min(1),
    STORAGE_ACCESS_KEY: z.string().min(1),
    STORAGE_SECRET_KEY: z.string().min(1),
    STORAGE_PRESIGN_TTL_SECONDS: intFromEnv(10, 3600).default(120),

    // --- Auth --------------------------------------------------------------
    // Separate key pairs for user and admin tokens: a stolen user token fails at
    // the signature, not at a role check someone could forget to apply.
    JWT_USER_PRIVATE_KEY_BASE64: z.string().default(''),
    JWT_USER_PUBLIC_KEY_BASE64: z.string().default(''),
    JWT_ADMIN_PRIVATE_KEY_BASE64: z.string().default(''),
    JWT_ADMIN_PUBLIC_KEY_BASE64: z.string().default(''),
    ACCESS_TOKEN_TTL_SECONDS: intFromEnv(60).default(900),
    REFRESH_TOKEN_TTL_SECONDS: intFromEnv(600).default(2_592_000),
    OTP_TTL_SECONDS: intFromEnv(30).default(300),
    OTP_MAX_ATTEMPTS: intFromEnv(1, 20).default(5),
    FIELD_ENCRYPTION_KEY_BASE64: z.string().default(''),
    ADMIN_SESSION_IDLE_TIMEOUT_SECONDS: intFromEnv(60).default(900),
    PIN_MAX_ATTEMPTS: intFromEnv(1, 20).default(5),
    PIN_LOCKOUT_SECONDS: intFromEnv(10).default(900),
    STEP_UP_NONCE_TTL_SECONDS: intFromEnv(10).default(300),

    // --- Providers ---------------------------------------------------------
    PAY_IN_PROVIDER: enumFromRecord(PAY_IN_PROVIDER_KIND).default(PAY_IN_PROVIDER_KIND.STUB),
    PAY_OUT_PROVIDER: enumFromRecord(PAY_OUT_PROVIDER_KIND).default(PAY_OUT_PROVIDER_KIND.STUB),
    STRIPE_SECRET_KEY: z.string().default(''),
    STRIPE_WEBHOOK_SECRET: z.string().default(''),
    STRIPE_PUBLISHABLE_KEY: z.string().default(''),
    ORANGE_MONEY_BASE_URL: z.string().default(''),
    ORANGE_MONEY_CLIENT_ID: z.string().default(''),
    ORANGE_MONEY_CLIENT_SECRET: z.string().default(''),
    ORANGE_MONEY_WEBHOOK_SECRET: z.string().default(''),
    HUB2_BASE_URL: z.string().default(''),
    HUB2_API_KEY: z.string().default(''),
    HUB2_WEBHOOK_SECRET: z.string().default(''),
    BIZAO_BASE_URL: z.string().default(''),
    BIZAO_API_KEY: z.string().default(''),
    BIZAO_WEBHOOK_SECRET: z.string().default(''),
    PROVIDER_HTTP_TIMEOUT_MS: intFromEnv(100, 120_000).default(10_000),
    PROVIDER_HTTP_RETRY_BUDGET: intFromEnv(0, 10).default(2),
    PROVIDER_CIRCUIT_FAILURE_THRESHOLD: intFromEnv(1, 100).default(5),
    PROVIDER_CIRCUIT_RESET_MS: intFromEnv(100).default(30_000),
    /** Preference order for the pay-out router, highest priority first. */
    PAY_OUT_PREFERENCE_ORDER: csv.default('ORANGE_MONEY_DIRECT,HUB2,BIZAO,STUB'),

    // --- Compliance --------------------------------------------------------
    COMPLIANCE_CEILING_WINDOW: enumFromRecord(COMPLIANCE_WINDOW).default(
      COMPLIANCE_WINDOW.ROLLING_30D,
    ),
    COMPLIANCE_TZ: z.string().default('UTC'),
    TIER_1_CEILING_XOF: bigintFromEnv.default('200000'),
    TIER_2_CEILING_XOF: bigintFromEnv.default('5000000'),
    COMPLIANCE_HOLD_TTL_SECONDS: intFromEnv(30).default(1_200),
    SANCTIONS_LIST_MAX_AGE_HOURS: intFromEnv(1).default(24),
    /** Trigram similarity above which a name is a potential sanctions match. */
    SANCTIONS_MATCH_THRESHOLD_BPS: intFromEnv(0, 10_000).default(8_500),
    /** Above this, the match is treated as confirmed without human review. */
    SANCTIONS_CONFIRM_THRESHOLD_BPS: intFromEnv(0, 10_000).default(9_800),
    VELOCITY_MAX_TX_PER_HOUR: intFromEnv(1).default(10),
    VELOCITY_MAX_TX_PER_DAY: intFromEnv(1).default(30),

    // --- Transaction engine ------------------------------------------------
    QUOTE_TTL_SECONDS: intFromEnv(30).default(900),
    PAYIN_AUTH_TIMEOUT_SECONDS: intFromEnv(30).default(900),
    PAYIN_AUTH_VALIDITY_SECONDS: intFromEnv(60).default(604_800),
    PAYOUT_POLL_MAX_ATTEMPTS: intFromEnv(1, 200).default(22),
    FLOAT_LOW_THRESHOLD_XOF: bigintFromEnv.default('5000000'),
    MIN_TRANSFER_EUR_CENTS: bigintFromEnv.default('500'),
    MAX_TRANSFER_EUR_CENTS: bigintFromEnv.default('300000'),
    /** How long a PAYOUT_UNKNOWN may sit before it is escalated to a human. */
    PAYOUT_UNKNOWN_ESCALATION_SECONDS: intFromEnv(30).default(300),
    TX_REFERENCE_PREFIX: z.string().default('CTR'),

    // --- Client-bundled vars, accepted so the schema can stay strict --------
    EXPO_PUBLIC_API_URL: z.string().optional(),
    VITE_API_URL: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    // In production nothing may fall back to an ephemeral key: a restart would
    // invalidate every live session and, worse, a second instance would sign with
    // a different key.
    if (env.NODE_ENV !== 'production') return;
    const required: ReadonlyArray<keyof typeof env> = [
      'JWT_USER_PRIVATE_KEY_BASE64',
      'JWT_USER_PUBLIC_KEY_BASE64',
      'JWT_ADMIN_PRIVATE_KEY_BASE64',
      'JWT_ADMIN_PUBLIC_KEY_BASE64',
      'FIELD_ENCRYPTION_KEY_BASE64',
    ];
    for (const key of required) {
      if (env[key] === '') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${String(key)} is required in production`,
        });
      }
    }
    if (env.PAY_IN_PROVIDER === PAY_IN_PROVIDER_KIND.STRIPE_CARD && env.STRIPE_SECRET_KEY === '') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['STRIPE_SECRET_KEY'],
        message: 'required when PAY_IN_PROVIDER=STRIPE_CARD',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

/**
 * Reads and validates the process environment exactly once.
 * Throws a readable aggregate error listing every offending variable, rather
 * than failing on the first one and hiding the rest.
 */
export function readEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (parsed.success) return parsed.data;
  const detail = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${detail}`);
}
