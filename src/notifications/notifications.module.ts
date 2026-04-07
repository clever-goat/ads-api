import { Module, forwardRef } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { AuthModule } from '../auth/auth.module';
import { Notification } from './notification.model';
import { NotificationPreference } from './notification-preference.model';
import { OrganizationMember } from '../organizations/organization-member.model';
import { GroupMember } from '../groups/group-member.model';
import { OrgContextGuard } from '../auth/guards/org-context.guard';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  imports: [
    SequelizeModule.forFeature([Notification, NotificationPreference, OrganizationMember, GroupMember]),
    forwardRef(() => AuthModule),
  ],
  providers: [NotificationsService, OrgContextGuard],
  controllers: [NotificationsController],
  exports: [NotificationsService],
})
export class NotificationsModule {}
