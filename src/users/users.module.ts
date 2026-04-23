import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { BullModule } from '@nestjs/bullmq';
import { UserDeletion } from './user-deletion.model';
import { UserExport } from './user-export.model';
import { Organization } from '../organizations/organization.model';
import { OrganizationMember } from '../organizations/organization-member.model';
import { GroupMember } from '../groups/group-member.model';
import { AppLoggerModule } from '../app-logger/app-logger.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { UserHardDeleteService } from './user-hard-delete.service';
import { UserExportService } from './user-export.service';
import { UserExportWorker } from './user-export.worker';
import { UserExportCleanupService } from './user-export-cleanup.service';
import { QUEUE_USER_EXPORT } from './users.constants';

/**
 * HTTP: DELETE /users/me, POST /users/me/exports, GET /users/me/exports,
 *       GET /users/me/exports/:id/download, DELETE /users/me/exports/:id.
 * Worker: UserHardDeleteService (30-day grace hard-delete),
 *         UserExportWorker (BullMQ export job processor),
 *         UserExportCleanupService (30-day file retention cron).
 * Crons only tick where ScheduleModule is loaded (WorkerModule).
 */
@Module({
  imports: [
    SequelizeModule.forFeature([
      UserDeletion,
      UserExport,
      Organization,
      OrganizationMember,
      GroupMember,
    ]),
    BullModule.registerQueue({ name: QUEUE_USER_EXPORT }),
    AppLoggerModule,
    NotificationsModule,
  ],
  controllers: [UsersController],
  providers: [
    UsersService,
    UserHardDeleteService,
    UserExportService,
    UserExportWorker,
    UserExportCleanupService,
  ],
  exports: [UsersService],
})
export class UsersModule {}
