import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { Group } from './group.model';
import { GroupMember } from './group-member.model';
import { OrganizationMember } from '../organizations/organization-member.model';
import { GroupsController } from './groups.controller';
import { GroupsService } from './groups.service';
import { GroupContextGuard } from '../auth/guards/group-context.guard';
import { GroupRoleGuard } from '../auth/guards/group-role.guard';

@Module({
  imports: [
    SequelizeModule.forFeature([Group, GroupMember, OrganizationMember]),
  ],
  controllers: [GroupsController],
  providers: [GroupsService, GroupContextGuard, GroupRoleGuard],
  exports: [GroupsService, GroupContextGuard, GroupRoleGuard, SequelizeModule],
})
export class GroupsModule {}
