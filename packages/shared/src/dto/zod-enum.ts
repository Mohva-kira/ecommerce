import { z } from 'zod';

/**
 * Builds a zod enum from a const object while PRESERVING the literal union.
 *
 * The naive version,
 *
 *   z.enum(Object.values(E) as [string, ...string[]])
 *
 * compiles but widens the inferred type to `string`. Every DTO built that way then
 * types `operator` as `string`, which silently defeats the point of having the enum:
 * the server can no longer hand a DTO field straight to a Prisma column, and a typo
 * becomes a runtime error instead of a compile error.
 *
 * Keeping the union means the three apps share one vocabulary that the compiler
 * actually checks.
 */
export function zodEnumOf<T extends Record<string, string>>(
  source: T,
): z.ZodEnum<[T[keyof T], ...T[keyof T][]]> {
  const values = Object.values(source) as [T[keyof T], ...T[keyof T][]];
  return z.enum(values);
}
