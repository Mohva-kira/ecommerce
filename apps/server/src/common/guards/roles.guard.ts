/**
 * RBAC with a DENY default.
 *
 * An admin route with no `@Roles()` is rejected, so a forgotten decorator fails closed.
 * Allow-by-default would make every new controller a potential data leak until someone
 * remembered to lock it down.
 */
import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AdminRole } from '@prisma/client';
import { ForbiddenError } from '../errors/domain-error';
import { ADMIN_PUBLIC_PATH } from './admin-jwt.guard';
import type { AdminRequest } from './request-context';

export const ROLES_KEY = 'corridor:roles';

/** Any of the listed roles suffices. ADMIN_SUPER always passes. */
export const Roles = (...roles: AdminRole[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const request = context.switchToHttp().getRequest<AdminRequest>();
    if (!request.path.includes('/admin/')) return true;
    if (ADMIN_PUBLIC_PATH.test(request.path)) return true;

    const required = this.reflector.getAllAndOverride<AdminRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (required === undefined || required.length === 0) {
      throw new ForbiddenError('this admin route declares no required role');
    }

    const admin = request.admin;
    if (!admin) throw new ForbiddenError('no admin on the request');
    if (admin.roles.includes('ADMIN_SUPER')) return true;
    if (!required.some((role) => admin.roles.includes(role))) {
      throw new ForbiddenError(`requires one of: ${required.join(', ')}`);
    }
    return true;
  }
}
