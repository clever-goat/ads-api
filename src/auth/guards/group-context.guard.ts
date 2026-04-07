import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Request } from 'express';
import { GroupMember } from '../../groups/group-member.model';
import { Group } from '../../groups/group.model';
import { OrganizationMember, OrgRole } from '../../organizations/organization-member.model';

@Injectable()
export class GroupContextGuard implements CanActivate {
  constructor(
    @InjectModel(GroupMember) private readonly groupMemberModel: typeof GroupMember,
    @InjectModel(Group) private readonly groupModel: typeof Group,
    @InjectModel(OrganizationMember) private readonly orgMemberModel: typeof OrganizationMember,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const groupId = request.headers['x-group-id'] as string | undefined;

    if (!groupId) {
      throw new UnauthorizedException('Missing X-Group-Id header');
    }

    const user = request['user'] as { id: string } | undefined;
    if (!user?.id) {
      throw new UnauthorizedException('No authenticated user');
    }

    // Verify the group exists and belongs to the org in context
    const group = await this.groupModel.findByPk(groupId);
    if (!group) {
      throw new ForbiddenException('Group not found');
    }

    const orgId = request['orgId'] as string | undefined;
    if (orgId && group.organizationId !== orgId) {
      throw new ForbiddenException('Group does not belong to this organization');
    }

    // Org admins bypass group membership check
    if (orgId) {
      const orgMember = await this.orgMemberModel.findOne({
        where: { organizationId: orgId, userId: user.id },
      });
      if (orgMember?.role === OrgRole.ORG_ADMIN) {
        request['groupId'] = groupId;
        request['groupRole'] = 'admin';
        return true;
      }
    }

    // Check group membership
    const groupMember = await this.groupMemberModel.findOne({
      where: { groupId, userId: user.id },
    });

    if (!groupMember) {
      throw new ForbiddenException('Not a member of this group');
    }

    request['groupId'] = groupId;
    request['groupRole'] = groupMember.role;
    return true;
  }
}
