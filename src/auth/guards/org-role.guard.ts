import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { OrgRole } from '../../organizations/organization-member.model';
import { ROLES_KEY } from '../decorators/require-role.decorator';

@Injectable()
export class OrgRoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<OrgRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) return true;

    const request = context.switchToHttp().getRequest();
    const orgRole = request.orgRole as OrgRole | undefined;

    if (!orgRole || !requiredRoles.includes(orgRole)) {
      throw new ForbiddenException('Insufficient role for this action');
    }

    return true;
  }
}
