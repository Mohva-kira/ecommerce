/**
 * `@Audited({ action, entityType })` plus the interceptor that writes the row.
 *
 * Only annotated routes are audited. A blanket "log every request" would bury the
 * entries that matter — a KYC document read, a ledger adjustment, a tier change —
 * under health checks, and architecture.md requires those specific reads to be
 * traceable.
 *
 * The entry is written AFTER a successful response, and failures are recorded too,
 * because "an analyst tried to open this document and was refused" is itself
 * something a regulator asks about.
 */
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { type Observable, from, throwError } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { AuditService, type ActorType } from '../../modules/audit/audit.service';

export const AUDITED_METADATA = 'corridor:audited';

export interface AuditedOptions {
  readonly action: string;
  readonly entityType: string;
  /** Route param holding the entity id, e.g. 'id' or 'userId'. */
  readonly idParam?: string;
  /** Include the request body in the payload. Off by default: bodies carry PII. */
  readonly includeBody?: boolean;
}

export const Audited = (options: AuditedOptions): MethodDecorator & ClassDecorator =>
  SetMetadata(AUDITED_METADATA, options);

interface AuditedRequest extends Request {
  requestId?: string;
  user?: { id: string };
  adminUser?: { id: string };
}

@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const options = this.reflector.getAllAndOverride<AuditedOptions | undefined>(
      AUDITED_METADATA,
      [context.getHandler(), context.getClass()],
    );
    if (options === undefined) return next.handle();

    const request = context.switchToHttp().getRequest<AuditedRequest>();
    const actorType: ActorType =
      request.adminUser !== undefined ? 'admin' : request.user !== undefined ? 'user' : 'system';
    const actorId = request.adminUser?.id ?? request.user?.id ?? null;
    const params = request.params as Record<string, string | undefined>;
    const entityId =
      options.idParam === undefined ? null : (params[options.idParam] ?? null);

    const base = {
      actorType,
      actorId,
      entityType: options.entityType,
      entityId,
      ipAddress: request.ip ?? null,
      userAgent: request.headers['user-agent'] ?? null,
      requestId: request.requestId ?? null,
    } as const;

    return next.handle().pipe(
      switchMap((payload) =>
        from(
          this.audit.recordSafe({
            ...base,
            action: options.action,
            payload: {
              outcome: 'SUCCESS',
              method: request.method,
              path: request.path,
              // Express types `body` as `any`; narrowed to `unknown` so an audit
              // payload can never smuggle an untyped value into the rest of the code.
              ...(options.includeBody === true ? { body: request.body as unknown } : {}),
            },
          }),
        ).pipe(switchMap(() => from([payload]))),
      ),
      catchError((error: unknown) =>
        from(
          this.audit.recordSafe({
            ...base,
            action: `${options.action}.denied`,
            payload: {
              outcome: 'FAILURE',
              method: request.method,
              path: request.path,
              reason: error instanceof Error ? error.message : String(error),
            },
          }),
        ).pipe(switchMap(() => throwError(() => error))),
      ),
    );
  }
}
