import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { SequelizeModule } from '@nestjs/sequelize';
import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
import { AppLoggerModule } from './app-logger/app-logger.module';
import { AdminAuditModule } from './admin-audit/admin-audit.module';
import { GroupsModule } from './groups/groups.module';
import { BillingModule } from './billing/billing.module';
import { PublishingModule } from './publishing/publishing.module';
import { RetentionModule } from './retention/retention.module';
import { PostLifecycleModule } from './post-lifecycle/post-lifecycle.module';
import { UsersModule } from './users/users.module';
import { AnalyticsModule } from './analytics/analytics.module';

/**
 * Worker-only module — bootstraps Bull queue processors and cron jobs.
 * No HTTP controllers, no Swagger, no CORS.
 * Shares the same models, services, and config as the API.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [
        `.env.${process.env.NODE_ENV ?? 'development'}.local`,
        `.env.${process.env.NODE_ENV ?? 'development'}`,
        '.env.local',
        '.env',
      ],
    }),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get<string>('REDIS_HOST', 'localhost'),
          port: config.get<number>('REDIS_PORT', 6379),
        },
      }),
    }),
    SequelizeModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        dialect: 'postgres',
        host: config.get<string>('DB_HOST'),
        port: config.get<number>('DB_PORT'),
        username: config.get<string>('DB_USER'),
        password: config.get<string>('DB_PASSWORD'),
        database: config.get<string>('DB_NAME'),
        autoLoadModels: true,
        synchronize: false,
        dialectOptions: {
          ssl: {
            require: true,
            rejectUnauthorized: false,
          },
        },
        logging: false,
      }),
    }),
    ScheduleModule.forRoot(),
    AppLoggerModule,
    AdminAuditModule,
    GroupsModule,
    BillingModule,
    PublishingModule,
    RetentionModule,
    PostLifecycleModule,
    UsersModule,
    AnalyticsModule,
  ],
})
export class WorkerModule {}
