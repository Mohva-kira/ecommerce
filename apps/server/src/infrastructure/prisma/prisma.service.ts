/**
 * PrismaService — layer 3 of the ledger immutability defence.
 *
 * Layers 1 and 2 (statement-level triggers and revoked privileges on
 * `app_runtime`) are what actually hold the line; they are in
 * prisma/migrations/*_ledger_immutability. This extension exists for a different
 * reason: it turns "Postgres raised P2010 with a plpgsql message" into a named
 * domain error at the call site, so a developer who writes
 * `prisma.ledgerEntry.update(...)` learns why it is wrong instead of debugging a
 * database error. Removing this layer would not weaken the invariant; it would
 * only make violating it harder to diagnose.
 */
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { LedgerImmutableError } from '../../common/errors/domain-error';
import { APP_CONFIG, type AppConfig } from '../../config';

/** The append-only models. Mirrors the tables carrying the Postgres triggers. */
const APPEND_ONLY_MODELS = ['LedgerEntry', 'LedgerTransaction', 'AuditLog'] as const;
const FORBIDDEN_OPERATIONS = [
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
] as const;

const FORBIDDEN = new Set<string>(FORBIDDEN_OPERATIONS);
const APPEND_ONLY = new Set<string>(APPEND_ONLY_MODELS);

/** The extended client type, so callers keep full type inference. */
export type ExtendedPrismaClient = ReturnType<typeof applyLedgerGuard>;

function applyLedgerGuard(client: PrismaClient) {
  return client.$extends({
    name: 'corridor-ledger-immutability',
    query: {
      $allModels: {
        // The extension is intentionally a single interceptor rather than one per
        // model: a new append-only table only needs adding to APPEND_ONLY_MODELS.
        async $allOperations({ model, operation, args, query }) {
          if (model !== undefined && APPEND_ONLY.has(model) && FORBIDDEN.has(operation)) {
            throw new LedgerImmutableError(operation, model);
          }
          return query(args);
        },
      },
    },
  });
}

/**
 * A transaction client inside `$transaction`. Prisma does not expose the extended
 * type for the callback argument, so it is named here once.
 */
export type PrismaTx = Omit<
  PrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private readonly base: PrismaClient;
  /** The guarded client. Everything in the app uses this. */
  readonly client: ExtendedPrismaClient;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.base = new PrismaClient({
      // The runtime connection is `app_runtime`, which has no UPDATE/DELETE on the
      // append-only tables. The schema's datasource points at the *migration* URL
      // because that is what `prisma migrate` must use; at runtime we override.
      datasources: { db: { url: this.config.database.url } },
      log: this.config.env === 'development' ? ['warn', 'error'] : ['error'],
    });
    this.client = applyLedgerGuard(this.base);
  }

  async onModuleInit(): Promise<void> {
    await this.base.$connect();
    this.logger.log('connected to Postgres');
  }

  async onModuleDestroy(): Promise<void> {
    await this.base.$disconnect();
  }

  /**
   * Serializable transaction.
   *
   * Every money-moving transition posts its journal inside the SAME transaction as
   * its status update, at Serializable isolation: the FSM edge and the double entry
   * must be atomic, or a crash between them leaves a transaction whose state and
   * ledger disagree, which no reconciliation job can repair unambiguously.
   */
  async serializable<T>(fn: (tx: PrismaTx) => Promise<T>): Promise<T> {
    return this.base.$transaction(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 5_000,
      timeout: 20_000,
    });
  }

  /** Default (ReadCommitted) transaction, for non-financial multi-row writes. */
  async transaction<T>(fn: (tx: PrismaTx) => Promise<T>): Promise<T> {
    return this.base.$transaction(fn, { maxWait: 5_000, timeout: 20_000 });
  }

  /** Raw escape hatch for the advisory-lock and aggregate SQL the engine needs. */
  get raw(): PrismaClient {
    return this.base;
  }

  async healthCheck(): Promise<boolean> {
    try {
      await this.base.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Maps a Postgres error raised by the immutability or balance triggers onto the
   * matching domain error, so an integration test and a caller see the same thing
   * whether the violation was caught in Node or in the database.
   */
  static isImmutabilityViolation(error: unknown): boolean {
    if (error instanceof LedgerImmutableError) return true;
    const message = error instanceof Error ? error.message : String(error);
    return message.includes('LEDGER_IMMUTABLE');
  }

  static isBalanceViolation(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return message.includes('LEDGER_UNBALANCED');
  }

  static isUniqueViolation(error: unknown, target?: string): boolean {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
    if (error.code !== 'P2002') return false;
    if (target === undefined) return true;
    const meta = error.meta as { target?: string[] | string } | undefined;
    const fields = Array.isArray(meta?.target) ? meta.target.join(',') : String(meta?.target ?? '');
    return fields.includes(target);
  }

  static isSerializationFailure(error: unknown): boolean {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      // P2034 = write conflict / deadlock detected, which under Serializable is the
      // expected outcome of a lost race and is safe to retry.
      return error.code === 'P2034';
    }
    const message = error instanceof Error ? error.message : '';
    return message.includes('could not serialize access');
  }
}
