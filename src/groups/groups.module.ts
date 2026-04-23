import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { Group } from './group.model';
import { GroupMember } from './group-member.model';
import { OrganizationMember } from '../organizations/organization-member.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { BrandIdentityScore } from '../brand-identities/brand-identity-score.model';
import { ContentPlan } from '../content-plans/content-plan.model';
import { GroupsController } from './groups.controller';
import { GroupsService } from './groups.service';
import { GroupContextGuard } from '../auth/guards/group-context.guard';
import { GroupRoleGuard } from '../auth/guards/group-role.guard';

@Module({
  imports: [
    SequelizeModule.forFeature([Group, GroupMember, OrganizationMember, BrandIdentity, BrandIdentityScore, ContentPlan]),
  ],
  controllers: [GroupsController],
  providers: [GroupsService, GroupContextGuard, GroupRoleGuard],
  exports: [GroupsService, GroupContextGuard, GroupRoleGuard, SequelizeModule],
})
export class GroupsModule {}
