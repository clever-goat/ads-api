import { Module, forwardRef } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { Organization } from './organization.model';
import { OrganizationMember } from './organization-member.model';
import { OrganizationsService } from './organizations.service';
import { OrganizationsController } from './organizations.controller';
import { OrgContextGuard } from '../auth/guards/org-context.guard';
import { OrgRoleGuard } from '../auth/guards/org-role.guard';
import { GroupsModule } from '../groups/groups.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    SequelizeModule.forFeature([Organization, OrganizationMember]),
    forwardRef(() => GroupsModule),
    forwardRef(() => NotificationsModule),
  ],
  providers: [OrganizationsService, OrgContextGuard, OrgRoleGuard],
  controllers: [OrganizationsController],
  exports: [OrganizationsService, OrgContextGuard, OrgRoleGuard, SequelizeModule],
})
export class OrganizationsModule {}
