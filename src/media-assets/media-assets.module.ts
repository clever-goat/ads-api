import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { MediaAsset } from './media-asset.model';
import { MediaFolder } from './media-folder.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { MediaAssetsController } from './media-assets.controller';
import { MediaAssetsService } from './media-assets.service';
import { MediaFoldersController } from './media-folders.controller';
import { MediaFoldersService } from './media-folders.service';
import { AuthModule } from '../auth/auth.module';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [
    SequelizeModule.forFeature([MediaAsset, MediaFolder, BrandIdentity]),
    AuthModule,
    AiModule,
  ],
  controllers: [MediaAssetsController, MediaFoldersController],
  providers: [MediaAssetsService, MediaFoldersService],
  exports: [MediaAssetsService, MediaFoldersService],
})
export class MediaAssetsModule {}
