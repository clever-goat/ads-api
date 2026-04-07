import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';
import { Organization } from '../organizations/organization.model';
import { OrganizationMember } from '../organizations/organization-member.model';
import { Group } from '../groups/group.model';
import { GroupMember } from '../groups/group-member.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { BrandIdentityScore } from '../brand-identities/brand-identity-score.model';
import { ContentPlan } from '../content-plans/content-plan.model';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    SequelizeModule.forFeature([
      Organization,
      OrganizationMember,
      Group,
      GroupMember,
      BrandIdentity,
      BrandIdentityScore,
      ContentPlan,
    ]),
    AuthModule,
  ],
  controllers: [OnboardingController],
  providers: [OnboardingService],
})
export class OnboardingModule {}
