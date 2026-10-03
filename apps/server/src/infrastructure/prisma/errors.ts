import { Prisma } from '@prisma/client';

/**
 * True for a unique-constraint violation (Prisma P2002).
 *
 * Lives next to PrismaService so callers that must not import the Prisma RUNTIME (the
 * boundary rule bans it in controllers and provider adapters) can still recognise the one
 * database error they handle on purpose: a redelivered webhook losing the race to insert.
 */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
