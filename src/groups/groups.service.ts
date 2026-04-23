import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Sequelize } from 'sequelize-typescript';
import { Group } from './group.model';
import { GroupMember, GroupRole } from './group-member.model';
import { OrganizationMember, OrgRole } from '../organizations/organization-member.model';
import { BrandIdentity, BrandIdentityStatus } from '../brand-identities/brand-identity.model';
import { BrandIdentityScore } from '../brand-identities/brand-identity-score.model';
import { ContentPlan } from '../content-plans/content-plan.model';
import { CreateGroupDto } from './dto/create-group.dto';
import { UpdateGroupDto } from './dto/update-group.dto';
import { AddGroupMemberDto, UpdateGroupMemberRoleDto } from './dto/add-group-member.dto';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

@Injectable()
export class GroupsService {
  constructor(
    private readonly sequelize: Sequelize,
    @InjectModel(Group) private readonly groupModel: typeof Group,
    @InjectModel(GroupMember) private readonly groupMemberModel: typeof GroupMember,
    @InjectModel(OrganizationMember) private readonly orgMemberModel: typeof OrganizationMember,
    @InjectModel(BrandIdentity) private readonly brandIdentityModel: typeof BrandIdentity,
    @InjectModel(BrandIdentityScore) private readonly brandIdentityScoreModel: typeof BrandIdentityScore,
    @InjectModel(ContentPlan) private readonly contentPlanModel: typeof ContentPlan,
  ) {}

  /** Create a group within an org. Only org admins can do this. */
  async create(orgId: string, dto: CreateGroupDto, userId: string): Promise<Group> {
    await this.requireOrgAdmin(orgId, userId);

    const transaction = await this.sequelize.transaction();

    try {
      const baseSlug = slugify(dto.name);
      let slug = baseSlug;
      let attempt = 0;
      while (await this.groupModel.findOne({ where: { organizationId: orgId, slug }, transaction })) {
        attempt++;
        slug = `${baseSlug}-${attempt}`;
      }

      const group = await this.groupModel.create(
        { organizationId: orgId, name: dto.name, slug, isDefault: false },
        { transaction },
      );

      // Creator becomes group admin
      await this.groupMemberModel.create(
        { groupId: group.id, userId, role: GroupRole.ADMIN },
        { transaction },
      );

      // Default Brand Identity (empty — user fills in details later)
      const brandIdentity = await this.brandIdentityModel.create(
        {
          groupId: group.id,
          name: dto.name,
          status: BrandIdentityStatus.ACTIVE,
          isDefault: true,
          config: {},
        },
        { transaction },
      );

      // Initial score (0 — nothing filled in yet)
      await this.brandIdentityScoreModel.create(
        {
          brandIdentityId: brandIdentity.id,
          overallScore: 0,
          breakdown: {
            toneProfile: 0,
            vocabulary: 0,
            targetAudience: 0,
            contentThemes: 0,
            examplePosts: 0,
            visualReferences: 0,
          },
          tips: [
            'Töltsd ki a márkakép alapjait a jobb eredményekért',
            'Adj hozzá célközönséget',
            'Állítsd be a hangnemet',
          ],
        },
        { transaction },
      );

      // Hidden "General" Content Plan (for Quick Generate)
      await this.contentPlanModel.create(
        {
          groupId: group.id,
          brandIdentityId: brandIdentity.id,
          name: 'Általános',
          internal: true,
          createdBy: userId,
        },
        { transaction },
      );

      await transaction.commit();
      return group;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  /** Create the default group for an org (called during org creation). */
  async createDefault(orgId: string, name: string, slug: string, userId: string): Promise<Group> {
    const group = await this.groupModel.create({
      organizationId: orgId,
      name,
      slug,
      isDefault: true,
    });

    await this.groupMemberModel.create({
      groupId: group.id,
      userId,
      role: GroupRole.ADMIN,
    });

    return group;
  }

  /** List all groups for an org. */
  async findAllForOrg(orgId: string): Promise<Group[]> {
    return this.groupModel.findAll({
      where: { organizationId: orgId },
      order: [['isDefault', 'DESC'], ['name', 'ASC']],
    });
  }

  /** Get a single group by ID. */
  async findOne(groupId: string): Promise<Group> {
    const group = await this.groupModel.findByPk(groupId, { include: [GroupMember] });
    if (!group) throw new NotFoundException('Group not found');
    return group;
  }

  /** Update group name. Cannot rename default group's slug. */
  async update(groupId: string, dto: UpdateGroupDto, orgId: string, userId: string): Promise<Group> {
    await this.requireOrgAdmin(orgId, userId);
    const group = await this.findOne(groupId);
    if (group.organizationId !== orgId) throw new ForbiddenException('Group does not belong to this org');

    const updates: Partial<{ name: string; slug: string; logoUrl: string; isDefault: boolean }> = {};
    if (dto.logoUrl !== undefined) updates.logoUrl = dto.logoUrl;
    if (dto.name) {
      updates.name = dto.name;
      const baseSlug = slugify(dto.name);
      let slug = baseSlug;
      let attempt = 0;
      while (true) {
        const existing = await this.groupModel.findOne({ where: { organizationId: orgId, slug } });
        if (!existing || existing.id === groupId) break;
        attempt++;
        slug = `${baseSlug}-${attempt}`;
      }
      updates.slug = slug;
    }

    // Set as default — unset the current default first
    if (dto.isDefault === true && !group.isDefault) {
      const currentDefault = await this.groupModel.findOne({
        where: { organizationId: orgId, isDefault: true },
      });
      if (currentDefault) {
        await currentDefault.update({ isDefault: false });
      }
      updates.isDefault = true;
    }

    await group.update(updates);
    return group;
  }

  /** Delete a group. Cannot delete the default group. */
  async delete(groupId: string, orgId: string, userId: string): Promise<void> {
    await this.requireOrgAdmin(orgId, userId);
    const group = await this.findOne(groupId);
    if (group.organizationId !== orgId) throw new ForbiddenException('Group does not belong to this org');
    if (group.isDefault) throw new BadRequestException('Cannot delete the default group');
    await group.destroy();
  }

  /** Add a member to a group. */
  async addMember(groupId: string, dto: AddGroupMemberDto, orgId: string, userId: string): Promise<GroupMember> {
    await this.requireOrgAdmin(orgId, userId);

    // Verify target user is an org member
    const orgMember = await this.orgMemberModel.findOne({
      where: { organizationId: orgId, userId: dto.userId },
    });
    if (!orgMember) throw new BadRequestException('User is not a member of this organization');

    const existing = await this.groupMemberModel.findOne({
      where: { groupId, userId: dto.userId },
    });
    if (existing) throw new ConflictException('User is already a member of this group');

    return this.groupMemberModel.create({
      groupId,
      userId: dto.userId,
      role: dto.role ?? GroupRole.EDITOR,
    });
  }

  /** Update a group member's role. */
  async updateMemberRole(
    groupId: string,
    targetUserId: string,
    dto: UpdateGroupMemberRoleDto,
    orgId: string,
    userId: string,
  ): Promise<GroupMember> {
    await this.requireOrgAdmin(orgId, userId);

    const member = await this.groupMemberModel.findOne({
      where: { groupId, userId: targetUserId },
    });
    if (!member) throw new NotFoundException('Group member not found');

    await member.update({ role: dto.role });
    return member;
  }

  /** Remove a member from a group. */
  async removeMember(groupId: string, targetUserId: string, orgId: string, userId: string): Promise<void> {
    await this.requireOrgAdmin(orgId, userId);

    const member = await this.groupMemberModel.findOne({
      where: { groupId, userId: targetUserId },
    });
    if (!member) throw new NotFoundException('Group member not found');

    await member.destroy();
  }

  /** Get members of a group. */
  async getMembers(groupId: string): Promise<GroupMember[]> {
    return this.groupMemberModel.findAll({
      where: { groupId },
      order: [['createdAt', 'ASC']],
    });
  }

  /**
   * Add a user to specific groups or all groups in an org.
   * Called during invite flow.
   */
  async addUserToGroups(
    orgId: string,
    userId: string,
    allGroups: boolean,
    groupIds: string[] | undefined,
    role: GroupRole = GroupRole.EDITOR,
  ): Promise<void> {
    let targetGroups: Group[];

    if (allGroups || !groupIds?.length) {
      targetGroups = await this.groupModel.findAll({ where: { organizationId: orgId } });
    } else {
      targetGroups = await this.groupModel.findAll({
        where: { organizationId: orgId, id: groupIds },
      });
    }

    for (const group of targetGroups) {
      const existing = await this.groupMemberModel.findOne({
        where: { groupId: group.id, userId },
      });
      if (!existing) {
        await this.groupMemberModel.create({ groupId: group.id, userId, role });
      }
    }
  }

  /**
   * Sync a user's group memberships — remove from groups not in the list, add to new ones.
   * If allGroups is true, adds to all org groups and removes from none.
   */
  async syncUserGroups(
    orgId: string,
    userId: string,
    allGroups: boolean,
    groupIds: string[] | undefined,
    role: GroupRole = GroupRole.EDITOR,
  ): Promise<void> {
    const orgGroups = await this.groupModel.findAll({ where: { organizationId: orgId } });
    const targetIds = new Set(
      allGroups || !groupIds?.length
        ? orgGroups.map((g) => g.id)
        : groupIds,
    );

    for (const group of orgGroups) {
      const existing = await this.groupMemberModel.findOne({
        where: { groupId: group.id, userId },
      });

      if (targetIds.has(group.id)) {
        // Should be in this group
        if (!existing) {
          await this.groupMemberModel.create({ groupId: group.id, userId, role });
        }
      } else {
        // Should NOT be in this group
        if (existing) {
          await existing.destroy();
        }
      }
    }
  }

  private async requireOrgAdmin(orgId: string, userId: string): Promise<void> {
    const membership = await this.orgMemberModel.findOne({
      where: { organizationId: orgId, userId },
    });
    if (!membership || membership.role !== OrgRole.ORG_ADMIN) {
      throw new ForbiddenException('Only org admins can manage groups');
    }
  }
}
