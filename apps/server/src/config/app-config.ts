/**
 * The typed configuration object every module receives by injection.
 *
 * Shaped by domain rather than mirroring the flat env file, so a service asks for
 * `config.compliance.tier1CeilingXof` instead of remembering a variable name. The
 * flat `Env` never leaves src/config.
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import type {
  ComplianceWindow,
  PayInProviderKind,
  PayOutProviderKind,
} from '@corridor/shared';
import { readEnv, type Env } from './env.schema';

export const APP_CONFIG = Symbol('APP_CONFIG');

export interface AppConfig {
  readonly env: 'development' | 'test' | 'production';
  readonly isProduction: boolean;
  readonly logLevel: Env['LOG_LEVEL'];

  readonly http: {
    readonly port: number;
    readonly apiPrefix: string;
    readonly adminApiPrefix: string;
    readonly corsOrigins: readonly string[];
  };

  readonly database: {
    readonly url: string;
    readonly migrationUrl: string;
  };

  readonly redis: {
    /** Cache + idempotency + Redlock. */
    readonly url: string;
    /** BullMQ only — a separate connection so a queue backlog cannot evict keys. */
    readonly queueUrl: string;
  };

  readonly storage: {
    readonly endpoint: string;
    readonly region: string;
    readonly bucket: string;
    readonly accessKey: string;
    readonly secretKey: string;
    readonly presignTtlSeconds: number;
  };

  readonly auth: {
    /** PKCS#8 PEM, Ed25519. Ephemeral in dev when the env var is empty. */
    readonly userPrivateKeyPem: string;
    readonly userPublicKeyPem: string;
    readonly adminPrivateKeyPem: string;
    readonly adminPublicKeyPem: string;
    readonly accessTokenTtlSeconds: number;
    readonly refreshTokenTtlSeconds: number;
    readonly otpTtlSeconds: number;
    readonly otpMaxAttempts: number;
    readonly pinMaxAttempts: number;
    readonly pinLockoutSeconds: number;
    readonly stepUpNonceTtlSeconds: number;
    readonly adminSessionIdleTimeoutSeconds: number;
    /** 32-byte AES-256-GCM key for field encryption (TOTP secrets). */
    readonly fieldEncryptionKey: Buffer;
  };

  readonly providers: {
    readonly payIn: PayInProviderKind;
    readonly payOut: PayOutProviderKind;
    readonly payOutPreferenceOrder: readonly string[];
    readonly httpTimeoutMs: number;
    readonly retryBudget: number;
    readonly circuitFailureThreshold: number;
    readonly circuitResetMs: number;
    readonly stripe: {
      readonly secretKey: string;
      readonly webhookSecret: string;
      readonly publishableKey: string;
    };
    readonly orangeMoney: {
      readonly baseUrl: string;
      readonly clientId: string;
      readonly clientSecret: string;
      readonly webhookSecret: string;
    };
    readonly hub2: { readonly baseUrl: string; readonly apiKey: string; readonly webhookSecret: string };
    readonly bizao: { readonly baseUrl: string; readonly apiKey: string; readonly webhookSecret: string };
  };

  readonly compliance: {
    readonly ceilingWindow: ComplianceWindow;
    readonly timezone: string;
    readonly tier1CeilingXof: bigint;
    readonly tier2CeilingXof: bigint;
    readonly holdTtlSeconds: number;
    readonly sanctionsListMaxAgeHours: number;
    readonly sanctionsMatchThresholdBps: number;
    readonly sanctionsConfirmThresholdBps: number;
    readonly velocityMaxTxPerHour: number;
    readonly velocityMaxTxPerDay: number;
  };

  readonly engine: {
    readonly quoteTtlSeconds: number;
    readonly payInAuthTimeoutSeconds: number;
    readonly payInAuthValiditySeconds: number;
    readonly payOutPollMaxAttempts: number;
    readonly floatLowThresholdXof: bigint;
    readonly minTransferEurCents: bigint;
    readonly maxTransferEurCents: bigint;
    readonly payoutUnknownEscalationSeconds: number;
    readonly referencePrefix: string;
  };
}

/** Decodes a base64 PEM, or mints an ephemeral Ed25519 pair outside production. */
function resolveKeyPair(
  privateB64: string,
  publicB64: string,
  label: string,
  isProduction: boolean,
): { privateKeyPem: string; publicKeyPem: string } {
  if (privateB64 !== '' && publicB64 !== '') {
    return {
      privateKeyPem: Buffer.from(privateB64, 'base64').toString('utf8'),
      publicKeyPem: Buffer.from(publicB64, 'base64').toString('utf8'),
    };
  }
  if (isProduction) {
    // Unreachable: the env schema already refuses to validate. Kept so the
    // invariant is local to this function too.
    throw new Error(`${label} signing key is required in production`);
  }
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  // eslint-disable-next-line no-console
  console.warn(
    `[config] ${label} JWT key not configured; generated an ephemeral Ed25519 pair. ` +
      'Tokens will not survive a restart. Set the *_KEY_BASE64 variables for a stable dev setup.',
  );
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

function resolveFieldKey(b64: string, isProduction: boolean): Buffer {
  if (b64 !== '') {
    const key = Buffer.from(b64, 'base64');
    if (key.length !== 32) {
      throw new Error('FIELD_ENCRYPTION_KEY_BASE64 must decode to exactly 32 bytes (AES-256)');
    }
    return key;
  }
  if (isProduction) throw new Error('FIELD_ENCRYPTION_KEY_BASE64 is required in production');
  return randomBytes(32);
}

export function buildAppConfig(env: Env = readEnv()): AppConfig {
  const isProduction = env.NODE_ENV === 'production';
  const userKeys = resolveKeyPair(
    env.JWT_USER_PRIVATE_KEY_BASE64,
    env.JWT_USER_PUBLIC_KEY_BASE64,
    'user',
    isProduction,
  );
  const adminKeys = resolveKeyPair(
    env.JWT_ADMIN_PRIVATE_KEY_BASE64,
    env.JWT_ADMIN_PUBLIC_KEY_BASE64,
    'admin',
    isProduction,
  );

  return {
    env: env.NODE_ENV,
    isProduction,
    logLevel: env.LOG_LEVEL,
    http: {
      port: env.PORT,
      apiPrefix: env.API_PREFIX,
      adminApiPrefix: env.ADMIN_API_PREFIX,
      corsOrigins: env.CORS_ALLOWED_ORIGINS,
    },
    database: { url: env.DATABASE_URL, migrationUrl: env.MIGRATION_DATABASE_URL },
    redis: { url: env.REDIS_URL, queueUrl: env.REDIS_QUEUE_URL },
    storage: {
      endpoint: env.STORAGE_ENDPOINT,
      region: env.STORAGE_REGION,
      bucket: env.STORAGE_BUCKET,
      accessKey: env.STORAGE_ACCESS_KEY,
      secretKey: env.STORAGE_SECRET_KEY,
      presignTtlSeconds: env.STORAGE_PRESIGN_TTL_SECONDS,
    },
    auth: {
      userPrivateKeyPem: userKeys.privateKeyPem,
      userPublicKeyPem: userKeys.publicKeyPem,
      adminPrivateKeyPem: adminKeys.privateKeyPem,
      adminPublicKeyPem: adminKeys.publicKeyPem,
      accessTokenTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenTtlSeconds: env.REFRESH_TOKEN_TTL_SECONDS,
      otpTtlSeconds: env.OTP_TTL_SECONDS,
      otpMaxAttempts: env.OTP_MAX_ATTEMPTS,
      pinMaxAttempts: env.PIN_MAX_ATTEMPTS,
      pinLockoutSeconds: env.PIN_LOCKOUT_SECONDS,
      stepUpNonceTtlSeconds: env.STEP_UP_NONCE_TTL_SECONDS,
      adminSessionIdleTimeoutSeconds: env.ADMIN_SESSION_IDLE_TIMEOUT_SECONDS,
      fieldEncryptionKey: resolveFieldKey(env.FIELD_ENCRYPTION_KEY_BASE64, isProduction),
    },
    providers: {
      payIn: env.PAY_IN_PROVIDER as PayInProviderKind,
      payOut: env.PAY_OUT_PROVIDER as PayOutProviderKind,
      payOutPreferenceOrder: env.PAY_OUT_PREFERENCE_ORDER,
      httpTimeoutMs: env.PROVIDER_HTTP_TIMEOUT_MS,
      retryBudget: env.PROVIDER_HTTP_RETRY_BUDGET,
      circuitFailureThreshold: env.PROVIDER_CIRCUIT_FAILURE_THRESHOLD,
      circuitResetMs: env.PROVIDER_CIRCUIT_RESET_MS,
      stripe: {
        secretKey: env.STRIPE_SECRET_KEY,
        webhookSecret: env.STRIPE_WEBHOOK_SECRET,
        publishableKey: env.STRIPE_PUBLISHABLE_KEY,
      },
      orangeMoney: {
        baseUrl: env.ORANGE_MONEY_BASE_URL,
        clientId: env.ORANGE_MONEY_CLIENT_ID,
        clientSecret: env.ORANGE_MONEY_CLIENT_SECRET,
        webhookSecret: env.ORANGE_MONEY_WEBHOOK_SECRET,
      },
      hub2: {
        baseUrl: env.HUB2_BASE_URL,
        apiKey: env.HUB2_API_KEY,
        webhookSecret: env.HUB2_WEBHOOK_SECRET,
      },
      bizao: {
        baseUrl: env.BIZAO_BASE_URL,
        apiKey: env.BIZAO_API_KEY,
        webhookSecret: env.BIZAO_WEBHOOK_SECRET,
      },
    },
    compliance: {
      ceilingWindow: env.COMPLIANCE_CEILING_WINDOW as ComplianceWindow,
      timezone: env.COMPLIANCE_TZ,
      tier1CeilingXof: env.TIER_1_CEILING_XOF,
      tier2CeilingXof: env.TIER_2_CEILING_XOF,
      holdTtlSeconds: env.COMPLIANCE_HOLD_TTL_SECONDS,
      sanctionsListMaxAgeHours: env.SANCTIONS_LIST_MAX_AGE_HOURS,
      sanctionsMatchThresholdBps: env.SANCTIONS_MATCH_THRESHOLD_BPS,
      sanctionsConfirmThresholdBps: env.SANCTIONS_CONFIRM_THRESHOLD_BPS,
      velocityMaxTxPerHour: env.VELOCITY_MAX_TX_PER_HOUR,
      velocityMaxTxPerDay: env.VELOCITY_MAX_TX_PER_DAY,
    },
    engine: {
      quoteTtlSeconds: env.QUOTE_TTL_SECONDS,
      payInAuthTimeoutSeconds: env.PAYIN_AUTH_TIMEOUT_SECONDS,
      payInAuthValiditySeconds: env.PAYIN_AUTH_VALIDITY_SECONDS,
      payOutPollMaxAttempts: env.PAYOUT_POLL_MAX_ATTEMPTS,
      floatLowThresholdXof: env.FLOAT_LOW_THRESHOLD_XOF,
      minTransferEurCents: env.MIN_TRANSFER_EUR_CENTS,
      maxTransferEurCents: env.MAX_TRANSFER_EUR_CENTS,
      payoutUnknownEscalationSeconds: env.PAYOUT_UNKNOWN_ESCALATION_SECONDS,
      referencePrefix: env.TX_REFERENCE_PREFIX,
    },
  };
}
