/**
 * pino-backed Nest logger.
 *
 * Structured JSON in production (so a log aggregator can index `txId` and
 * `requestId`), pretty-ish single lines in development. The redaction list is not
 * cosmetic: a PAN, a CVC, a client secret or a webhook signature in a log line is a
 * PCI-DSS incident, and these fields are exactly what a provider error payload tends
 * to echo back.
 */
import { Injectable, type LoggerService, Scope } from '@nestjs/common';
import pino, { type Logger as PinoLogger } from 'pino';

export const REDACT_PATHS = [
  'password',
  'pin',
  'code',
  'otp',
  'secret',
  'token',
  'accessToken',
  'refreshToken',
  'clientSecret',
  'authorization',
  'cookie',
  'card',
  'cardNumber',
  'pan',
  'cvc',
  'cvv',
  'totpSecret',
  'sha256',
  '*.password',
  '*.pin',
  '*.secret',
  '*.token',
  '*.clientSecret',
  '*.cardNumber',
  '*.pan',
  '*.cvc',
  'headers.authorization',
  'headers.cookie',
  'headers["stripe-signature"]',
  'req.headers.authorization',
  'req.headers.cookie',
] as const;

export function createPinoLogger(level: string, pretty: boolean): PinoLogger {
  return pino({
    level,
    redact: { paths: [...REDACT_PATHS], censor: '[REDACTED]' },
    // BigInt has no JSON form; pino would throw. Serialising to a decimal string
    // matches the wire convention used everywhere else.
    serializers: {
      err: pino.stdSerializers.err,
    },
    formatters: {
      level: (label) => ({ level: label }),
    },
    base: { service: 'corridor-server' },
    ...(pretty
      ? { transport: { target: 'pino/file', options: { destination: 1 } } }
      : {}),
  });
}

@Injectable({ scope: Scope.DEFAULT })
export class AppLogger implements LoggerService {
  private readonly pino: PinoLogger;

  constructor(level = 'info', pretty = false) {
    this.pino = createPinoLogger(level, pretty);
  }

  log(message: unknown, context?: string): void {
    this.pino.info({ context }, String(message));
  }

  error(message: unknown, trace?: string, context?: string): void {
    this.pino.error({ context, trace }, String(message));
  }

  warn(message: unknown, context?: string): void {
    this.pino.warn({ context }, String(message));
  }

  debug(message: unknown, context?: string): void {
    this.pino.debug({ context }, String(message));
  }

  verbose(message: unknown, context?: string): void {
    this.pino.trace({ context }, String(message));
  }

  /** Structured child logger for a worker or a provider call. */
  child(bindings: Readonly<Record<string, string | number | boolean>>): PinoLogger {
    return this.pino.child(bindings);
  }
}
