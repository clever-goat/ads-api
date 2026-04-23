import { Module } from '@nestjs/common';
import { AppLoggerModule } from '../app-logger/app-logger.module';
import { AiService } from './ai.service';
import { ContentModerationService } from './content-moderation.service';

@Module({
  imports: [AppLoggerModule],
  providers: [AiService, ContentModerationService],
  exports: [AiService, ContentModerationService],
})
export class AiModule {}
