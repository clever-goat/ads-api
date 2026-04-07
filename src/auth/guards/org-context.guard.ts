import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Request } from 'express';
import { OrganizationMember } from '../../organizations/organization-member.model';

@Injectable()
export class OrgContextGuard implements CanActivate {
  constructor(
    @InjectModel(OrganizationMember)
    private readonly memberModel: typeof OrganizationMember,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const orgId = request.headers['x-organization-id'] as string | undefined;

    if (!orgId) {
      throw new UnauthorizedException('Missing X-Organization-Id header');
    }

    const user = request['user'] as { id: string } | undefined;
    if (!user?.id) {
      throw new UnauthorizedException('No authenticated user');
    }

    const member = await this.memberModel.findOne({
      where: { organizationId: orgId, userId: user.id },
    });

    if (!member) {
      throw new ForbiddenException('Not a member of this organization');
    }

    request['orgId'] = orgId;
    request['orgRole'] = member.role;
    return true;
  }
}
