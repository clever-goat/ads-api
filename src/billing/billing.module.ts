import { Module, Global } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { BillingService } from './billing.service';
import { UsageEvent } from '../usage/usage-event.model';
import { Group } from '../groups/group.model';
import { Post } from '../posts/post.model';

@Global()
@Module({
  imports: [SequelizeModule.forFeature([UsageEvent, Group, Post])],
  providers: [BillingService],
  exports: [BillingService],
})
export class BillingModule {}
