import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { SequelizeModule } from '@nestjs/sequelize';
import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { GroupsModule } from './groups/groups.module';
import { FeedbackModule } from './feedback/feedback.module';
import { NotificationsModule } from './notifications/notifications.module';
import { EmailModule } from './email/email.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { PostsModule } from './posts/posts.module';
import { UsageModule } from './usage/usage.module';
import { BrandIdentitiesModule } from './brand-identities/brand-identities.module';
import { ContentPlansModule } from './content-plans/content-plans.module';
import { AppLoggerModule } from './app-logger/app-logger.module';
import { AdminAuditModule } from './admin-audit/admin-audit.module';
import { BillingModule } from './billing/billing.module';
import { MediaAssetsModule } from './media-assets/media-assets.module';
import { PublishingModule } from './publishing/publishing.module';
import { SocialConnectionsModule } from './social-connections/social-connections.module';
import { UsersModule } from './users/users.module';
import { AnalyticsModule } from './analytics/analytics.module';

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
        logging:
          config.get<string>('NODE_ENV') === 'development'
            ? console.log
            : false,
      }),
    }),
    ScheduleModule.forRoot(),
    // Global rate limiting. Defaults are conservative — specific endpoints
    // (auth, AI generation, uploads) tighten them via @Throttle overrides.
    // Bucket keys default to client IP; authenticated routes could pick up
    // userId via a custom tracker if we need per-user fairness later.
    ThrottlerModule.forRoot([
      { name: 'short', ttl: 1000, limit: 10 }, // 10 req / sec burst cap
      { name: 'medium', ttl: 60_000, limit: 120 }, // 120 req / min sustained
    ]),
    AppLoggerModule,
    AdminAuditModule,
    BillingModule,
    HealthModule,
    AuthModule,
    OrganizationsModule,
    GroupsModule,
    FeedbackModule,
    NotificationsModule,
    EmailModule,
    BrandIdentitiesModule,
    ContentPlansModule,
    OnboardingModule,
    PostsModule,
    MediaAssetsModule,
    UsageModule,
    PublishingModule,
    SocialConnectionsModule,
    UsersModule,
    AnalyticsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
