import { ConflictException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Sequelize } from 'sequelize-typescript';
import { Organization } from '../organizations/organization.model';
import { OrganizationMember, OrgRole } from '../organizations/organization-member.model';
import { Group } from '../groups/group.model';
import { GroupMember, GroupRole } from '../groups/group-member.model';
import { BrandIdentity, BrandIdentityStatus } from '../brand-identities/brand-identity.model';
import { BrandIdentityScore } from '../brand-identities/brand-identity-score.model';
import { ContentPlan } from '../content-plans/content-plan.model';
import { OnboardingSetupDto } from './dto/setup.dto';
import { TONE_PRESET_CONFIGS } from './tone-presets';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function capitalizePreset(preset: string): string {
  return preset.charAt(0).toUpperCase() + preset.slice(1);
}

@Injectable()
export class OnboardingService {
  constructor(
    private readonly sequelize: Sequelize,
    @InjectModel(Organization)
    private readonly orgModel: typeof Organization,
    @InjectModel(OrganizationMember)
    private readonly orgMemberModel: typeof OrganizationMember,
    @InjectModel(Group)
    private readonly groupModel: typeof Group,
    @InjectModel(GroupMember)
    private readonly groupMemberModel: typeof GroupMember,
    @InjectModel(BrandIdentity)
    private readonly brandIdentityModel: typeof BrandIdentity,
    @InjectModel(BrandIdentityScore)
    private readonly brandIdentityScoreModel: typeof BrandIdentityScore,
    @InjectModel(ContentPlan)
    private readonly contentPlanModel: typeof ContentPlan,
  ) {}

  async setup(dto: OnboardingSetupDto, userId: string, userEmail: string) {
    // Check if user already has an org
    const existing = await this.orgModel.findOne({ where: { ownerUserId: userId } });
    if (existing) {
      throw new ConflictException('User already has an organization');
    }

    const transaction = await this.sequelize.transaction();

    try {
      // 1. Organization
      const baseSlug = slugify(dto.organizationName);
      let slug = baseSlug;
      let attempt = 0;
      while (await this.orgModel.findOne({ where: { slug }, transaction })) {
        attempt++;
        slug = `${baseSlug}-${attempt}`;
      }

      const org = await this.orgModel.create(
        {
          name: dto.organizationName,
          slug,
          ownerUserId: userId,
        },
        { transaction },
      );

      // 2. Organization member (owner)
      await this.orgMemberModel.create(
        {
          organizationId: org.id,
          userId,
          email: userEmail,
          role: OrgRole.ORG_ADMIN,
          joinedAt: new Date(),
        },
        { transaction },
      );

      // 3. Default Group (= Project)
      const groupSlug = slugify(dto.projectName);
      const group = await this.groupModel.create(
        {
          organizationId: org.id,
          name: dto.projectName,
          slug: groupSlug || 'default',
          isDefault: true,
        },
        { transaction },
      );

      // 4. Group member
      await this.groupMemberModel.create(
        {
          groupId: group.id,
          userId,
          role: GroupRole.ADMIN,
        },
        { transaction },
      );

      // 5. Brand Identity (from tone preset)
      const presetConfig = TONE_PRESET_CONFIGS[dto.tonePreset];
      const brandIdentity = await this.brandIdentityModel.create(
        {
          groupId: group.id,
          name: capitalizePreset(dto.tonePreset),
          status: BrandIdentityStatus.ACTIVE,
          isDefault: true,
          oneLiner: dto.oneLiner || null,
          config: {
            ...presetConfig,
            industry: dto.industry || null,
            timezone: dto.timezone,
          },
        },
        { transaction },
      );

      // 6. Brand Identity Score (initial — low since not much is filled in yet)
      await this.brandIdentityScoreModel.create(
        {
          brandIdentityId: brandIdentity.id,
          overallScore: 15, // Minimal setup — only preset + oneLiner
          breakdown: {
            toneProfile: 100,
            vocabulary: 0,
            targetAudience: 0,
            contentThemes: 0,
            examplePosts: 0,
            visualReferences: 0,
          },
          tips: [
            'Adj hozzá célközönséget a jobb eredményekért',
            'Tölts fel példa posztokat amik tetszenek',
            'Állítsd be a tiltott kifejezéseket',
          ],
        },
        { transaction },
      );

      // 7. Hidden "General" Content Plan (for Quick Generate)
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

      return {
        organization: { id: org.id, name: org.name, slug: org.slug },
        project: { id: group.id, name: group.name },
        brandIdentity: { id: brandIdentity.id, name: brandIdentity.name },
      };
    } catch (error) {
      await transaction.rollback();
      if (error instanceof ConflictException) throw error;
      throw new InternalServerErrorException('Onboarding failed — all changes rolled back');
    }
  }
}
