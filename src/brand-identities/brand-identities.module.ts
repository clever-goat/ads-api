import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { BrandIdentity } from './brand-identity.model';
import { BrandIdentityScore } from './brand-identity-score.model';
import { BrandIdentitiesService } from './brand-identities.service';
import { BrandIdentityScoreService } from './brand-identity-score.service';
import { BrandIdentitiesController } from './brand-identities.controller';
import { AuthModule } from '../auth/auth.module';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [
    SequelizeModule.forFeature([BrandIdentity, BrandIdentityScore]),
    AuthModule,
    AiModule,
  ],
  controllers: [BrandIdentitiesController],
  providers: [BrandIdentitiesService, BrandIdentityScoreService],
  exports: [BrandIdentitiesService, BrandIdentityScoreService, SequelizeModule],
})
export class BrandIdentitiesModule {}
