import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { SocialConnection } from './social-connection.model';
import { Group } from '../groups/group.model';
import { SocialConnectionsService } from './social-connections.service';
import { SocialConnectionsController } from './social-connections.controller';
import { EncryptionService } from './encryption.service';
import { FacebookOAuthService } from './facebook-oauth.service';
import { TokenRefreshService } from './token-refresh.service';
import { PlatformAdapterRegistry } from './platform-adapters/platform-adapter.registry';
import { PLATFORM_ADAPTERS } from './platform-adapters/platform-adapter.interface';
import { FacebookAdapter } from './platform-adapters/facebook.adapter';
import { LinkedInAdapter } from './platform-adapters/linkedin.adapter';
import { BillingModule } from '../billing/billing.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    SequelizeModule.forFeature([SocialConnection, Group]),
    BillingModule,
    AuthModule,
    NotificationsModule,
  ],
  controllers: [SocialConnectionsController],
  providers: [
    SocialConnectionsService,
    EncryptionService,
    FacebookOAuthService,
    FacebookAdapter,
    LinkedInAdapter,
    {
      provide: PLATFORM_ADAPTERS,
      useFactory: (facebook: FacebookAdapter, linkedin: LinkedInAdapter) => [
        facebook,
        linkedin,
      ],
      inject: [FacebookAdapter, LinkedInAdapter],
    },
    PlatformAdapterRegistry,
    TokenRefreshService,
  ],
  exports: [
    SocialConnectionsService,
    EncryptionService,
    PlatformAdapterRegistry,
    TokenRefreshService,
    SequelizeModule,
  ],
})
export class SocialConnectionsModule {}
