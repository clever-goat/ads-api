import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@supabase/supabase-js';
import { Organization } from './organization.model';
import { OrganizationMember, OrgRole } from './organization-member.model';
import { CreateOrganizationDto } from './dto/create-organization.dto';
import { InviteMemberDto } from './dto/invite-member.dto';
import { UpdateMemberRoleDto } from './dto/update-member-role.dto';
import { UpdateOrganizationDto } from './dto/update-organization.dto';
import { GroupsService } from '../groups/groups.service';
import { GroupRole } from '../groups/group-member.model';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationCategory } from '../notifications/notification.model';
import { Inject, forwardRef } from '@nestjs/common';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

@Injectable()
export class OrganizationsService {
  constructor(
    @InjectModel(Organization)
    private readonly orgModel: typeof Organization,
    @InjectModel(OrganizationMember)
    private readonly memberModel: typeof OrganizationMember,
    private readonly config: ConfigService,
    @Inject(forwardRef(() => GroupsService))
    private readonly groupsService: GroupsService,
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService: NotificationsService,
  ) {}

  async create(dto: CreateOrganizationDto, userId: string, userEmail: string): Promise<Organization> {
    // 1:1 model — if user already owns an org, return it
    const existing = await this.orgModel.findOne({ where: { ownerUserId: userId } });
    if (existing) return existing;

    const baseSlug = slugify(dto.name);
    let slug = baseSlug;
    let attempt = 0;
    while (await this.orgModel.findOne({ where: { slug } })) {
      attempt++;
      slug = `${baseSlug}-${attempt}`;
    }

    const org = await this.orgModel.create({
      name: dto.name,
      slug,
      ownerUserId: userId,
    });
    await this.memberModel.create({
      organizationId: org.id,
      userId,
      email: userEmail,
      role: OrgRole.ORG_ADMIN,
      joinedAt: new Date(),
    });

    // Create default group
    const defaultGroup = await this.groupsService.createDefault(org.id, dto.name, slug, userId);

    // Return org with default group ID for onboarding
    return Object.assign(org.toJSON(), { defaultGroupId: defaultGroup.id });
  }

  async findMyOrgs(userId: string) {
    const memberships = await this.memberModel.findAll({
      where: { userId },
      include: [{ model: Organization, include: ['groups'] }],
    });
    return memberships.map((m) => ({
      org: m.organization,
      role: m.role,
      groups: m.organization?.groups ?? [],
    }));
  }

  async getMembers(orgId: string) {
    const members = await this.memberModel.findAll({
      where: { organizationId: orgId },
      order: [['invitedAt', 'ASC']],
    });

    const groups = await this.groupsService.findAllForOrg(orgId);
    const allGroupIds = groups.map((g) => g.id);

    // Build userId → groupIds map from group_members
    const userGroupMap = new Map<string, string[]>();
    for (const group of groups) {
      const groupMembers = await this.groupsService.getMembers(group.id);
      for (const gm of groupMembers) {
        const list = userGroupMap.get(gm.userId) ?? [];
        list.push(group.id);
        userGroupMap.set(gm.userId, list);
      }
    }

    return members.map((m) => {
      const memberGroupIds = userGroupMap.get(m.userId) ?? [];
      return {
        id: m.id,
        userId: m.userId,
        email: m.email,
        role: m.role,
        invitedAt: m.invitedAt,
        joinedAt: m.joinedAt,
        groupIds: memberGroupIds,
        allGroups: memberGroupIds.length >= allGroupIds.length,
      };
    });
  }

  async invite(orgId: string, dto: InviteMemberDto): Promise<{ ok: true }> {
    const existing = await this.memberModel.findOne({
      where: { organizationId: orgId, email: dto.email },
    });
    if (existing) throw new ConflictException('User already invited to this organization');

    const supabase = createClient(
      this.config.get<string>('SUPABASE_URL')!,
      this.config.get<string>('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    const { data, error } = await supabase.auth.admin.inviteUserByEmail(dto.email, {
      data: { organizationId: orgId },
    });

    if (error) throw new InternalServerErrorException(`Failed to send invite: ${error.message}`);

    await this.memberModel.create({
      organizationId: orgId,
      userId: data.user.id,
      email: dto.email,
      role: dto.role ?? OrgRole.EDITOR,
      joinedAt: null,
    });

    // Add to groups
    const groupRole = dto.role === OrgRole.ORG_ADMIN ? GroupRole.ADMIN : (dto.role === OrgRole.VIEWER ? GroupRole.VIEWER : GroupRole.EDITOR);
    await this.groupsService.addUserToGroups(
      orgId,
      data.user.id,
      dto.allGroups !== false,
      dto.groupIds,
      groupRole,
    );

    // Notification: member invited
    this.notificationsService.send({
      orgId,
      category: NotificationCategory.MEMBER_INVITED,
      titleKey: 'member_invited.title',
      titleVars: { email: dto.email },
      bodyKey: 'member_invited.body',
    }).catch(() => {});

    return { ok: true };
  }

  async updateMemberRole(
    orgId: string,
    targetUserId: string,
    dto: UpdateMemberRoleDto,
    requestingUserId: string,
  ): Promise<OrganizationMember> {
    if (targetUserId === requestingUserId) {
      throw new ForbiddenException('Cannot change your own role');
    }

    // Prevent changing the owner's role
    const org = await this.orgModel.findByPk(orgId);
    if (org && org.ownerUserId === targetUserId) {
      throw new ForbiddenException('Cannot change the organization owner\'s role');
    }

    const member = await this.memberModel.findOne({
      where: { organizationId: orgId, userId: targetUserId },
    });
    if (!member) throw new NotFoundException('Member not found');

    await member.update({ role: dto.role });

    // Sync group memberships if provided
    if (dto.allGroups !== undefined || dto.groupIds !== undefined) {
      const groupRole = dto.role === OrgRole.ORG_ADMIN ? GroupRole.ADMIN : (dto.role === OrgRole.VIEWER ? GroupRole.VIEWER : GroupRole.EDITOR);
      await this.groupsService.syncUserGroups(
        orgId,
        targetUserId,
        dto.allGroups !== false,
        dto.groupIds,
        groupRole,
      );
    }

    return member;
  }


  async update(
    orgId: string,
    dto: UpdateOrganizationDto,
    requestingUserId: string,
  ): Promise<Organization> {
    const membership = await this.memberModel.findOne({
      where: { organizationId: orgId, userId: requestingUserId },
    });
    if (!membership || membership.role !== OrgRole.ORG_ADMIN) {
      throw new ForbiddenException('Only org admins can update the organization');
    }

    const org = await this.orgModel.findByPk(orgId);
    if (!org) throw new NotFoundException('Organization not found');

    const updates: Partial<{ name: string; logoUrl: string; slug: string }> = {};
    if (dto.name && dto.name !== org.name) {
      updates.name = dto.name;
      const baseSlug = slugify(dto.name);
      let slug = baseSlug;
      let attempt = 0;
      while (true) {
        const existing = await this.orgModel.findOne({ where: { slug } });
        if (!existing || existing.id === orgId) break;
        attempt++;
        slug = `${baseSlug}-${attempt}`;
      }
      updates.slug = slug;
    }
    if (dto.logoUrl !== undefined) updates.logoUrl = dto.logoUrl;

    await org.update(updates);
    return org;
  }

  async removeMember(
    orgId: string,
    targetUserId: string,
    requestingUserId: string,
  ): Promise<{ ok: true }> {
    if (targetUserId === requestingUserId) {
      throw new ForbiddenException('Cannot remove yourself from the organization');
    }

    // Prevent removing the owner
    const org = await this.orgModel.findByPk(orgId);
    if (org && org.ownerUserId === targetUserId) {
      throw new ForbiddenException('Cannot remove the organization owner');
    }

    const member = await this.memberModel.findOne({
      where: { organizationId: orgId, userId: targetUserId },
    });
    if (!member) throw new NotFoundException('Member not found');

    await member.destroy();
    return { ok: true };
  }

  async deleteOrganization(
    orgId: string,
    requestingUserId: string,
  ): Promise<{ ok: true }> {
    const membership = await this.memberModel.findOne({
      where: { organizationId: orgId, userId: requestingUserId },
    });
    if (!membership || membership.role !== OrgRole.ORG_ADMIN) {
      throw new ForbiddenException('Only org admins can delete the organization');
    }

    const org = await this.orgModel.findByPk(orgId);
    if (!org) throw new NotFoundException('Organization not found');

    // Remove all members first, then the org
    await this.memberModel.destroy({ where: { organizationId: orgId } });
    await org.destroy();

    return { ok: true };
  }
}
