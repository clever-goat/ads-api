import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { SequelizeModule } from '@nestjs/sequelize';
import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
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
import { BillingModule } from './billing/billing.module';
import { MediaAssetsModule } from './media-assets/media-assets.module';
import { PublishingModule } from './publishing/publishing.module';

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
    AppLoggerModule,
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
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
