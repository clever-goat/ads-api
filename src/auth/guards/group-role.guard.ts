import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GroupRole } from '../../groups/group-member.model';
import { GROUP_ROLES_KEY } from '../decorators/require-group-role.decorator';

@Injectable()
export class GroupRoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<GroupRole[]>(GROUP_ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) return true;

    const request = context.switchToHttp().getRequest();
    const groupRole = request.groupRole as GroupRole | undefined;

    if (!groupRole || !requiredRoles.includes(groupRole)) {
      throw new ForbiddenException('Insufficient group role for this action');
    }

    return true;
  }
}
