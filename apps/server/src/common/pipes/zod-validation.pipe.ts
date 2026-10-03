/**
 * Validates a request body or query against a zod schema from `@corridor/shared`.
 *
 * The DTOs of the contract are zod schemas, so they are the single source of truth for
 * both the server and the clients. Re-declaring them as class-validator classes for Nest
 * would give two definitions of every payload that can drift apart; this pipe consumes
 * the contract directly.
 *
 * Unknown keys are REJECTED rather than stripped, mirroring `forbidNonWhitelisted` from
 * code-standards.md: silently dropping a field the client believed it was sending hides
 * bugs, and in a payments API a "silently ignored" amount is a dangerous one.
 */
import { Injectable, type PipeTransform } from '@nestjs/common';
import type { ZodTypeAny, z } from 'zod';
import { ValidationError } from '../errors/domain-error';

@Injectable()
export class ZodValidationPipe<S extends ZodTypeAny> implements PipeTransform<unknown, z.infer<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const target = this.schema as unknown as { strict?: () => ZodTypeAny };
    // `.strict()` exists only on object schemas; refined or union schemas validate as
    // declared.
    const schema = typeof target.strict === 'function' ? target.strict() : this.schema;

    const result = schema.safeParse(value);
    if (result.success) return result.data as z.infer<S>;

    const fields: Record<string, string[]> = {};
    for (const issue of result.error.issues) {
      const path = issue.path.length === 0 ? '_' : issue.path.join('.');
      (fields[path] ??= []).push(issue.message);
    }
    throw new ValidationError('request validation failed', fields);
  }
}

/** Shorthand for `@Body(zod(schema))`. */
export const zod = <S extends ZodTypeAny>(schema: S): ZodValidationPipe<S> =>
  new ZodValidationPipe(schema);
