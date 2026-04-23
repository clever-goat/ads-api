import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { MediaAssetsService } from './media-assets.service';
import { GenerateImageDto } from './dto/generate-image.dto';
import { MEDIA_UPLOAD_OPTIONS } from './media-upload.constants';

@ApiTags('media-assets')
@Controller('groups/:groupId/media')
@UseGuards(SupabaseAuthGuard)
@ApiBearerAuth('supabase-jwt')
export class MediaAssetsController {
  constructor(private readonly service: MediaAssetsService) {}

  @Get()
  @ApiOperation({
    summary: 'List media assets (optionally filtered by folder)',
  })
  @ApiQuery({
    name: 'folderId',
    required: false,
    description:
      'Filter by folder ID. "root" = root-level only, omit = all assets.',
  })
  async findAll(
    @Param('groupId') groupId: string,
    @Query('folderId') folderId?: string,
  ) {
    if (folderId === 'root') {
      return this.service.findAll(groupId, null);
    }
    return this.service.findAll(groupId, folderId);
  }

  @Throttle({ short: { ttl: 60_000, limit: 3 }, medium: { ttl: 3600_000, limit: 30 } })
  @Post('generate')
  @ApiOperation({ summary: 'Generate an image with AI (DALL-E)' })
  @ApiResponse({ status: 201, description: 'Image generated and stored' })
  async generate(
    @Param('groupId') groupId: string,
    @Body() dto: GenerateImageDto,
    @CurrentUser() user: { id: string; email: string },
  ) {
    return this.service.generateImage(groupId, dto, user.id);
  }

  @Throttle({ short: { ttl: 60_000, limit: 20 }, medium: { ttl: 3600_000, limit: 300 } })
  @Post('upload')
  @ApiOperation({ summary: 'Upload an image file (optionally into a folder)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', MEDIA_UPLOAD_OPTIONS))
  async upload(
    @Param('groupId') groupId: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: { id: string; email: string },
    @Body('folderId') folderId?: string,
  ) {
    if (!file) {
      throw new BadRequestException(
        'Nincs fájl csatolva. Használd a "file" mező nevet.',
      );
    }
    return this.service.upload(groupId, file, user.id, folderId || null);
  }

  @Patch(':id/move')
  @ApiOperation({ summary: 'Move a media asset to a folder (or root)' })
  @ApiResponse({ status: 200, description: 'Asset moved' })
  async move(
    @Param('groupId') groupId: string,
    @Param('id') id: string,
    @Body() body: { folderId: string | null },
  ) {
    return this.service.move(id, groupId, body.folderId);
  }

  @Post('bulk-move')
  @ApiOperation({ summary: 'Move multiple assets to a folder at once' })
  @ApiResponse({ status: 200, description: 'Assets moved' })
  async bulkMove(
    @Param('groupId') groupId: string,
    @Body() body: { assetIds: string[]; folderId: string | null },
  ) {
    return this.service.bulkMove(body.assetIds, groupId, body.folderId);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a media asset' })
  async delete(@Param('groupId') groupId: string, @Param('id') id: string) {
    return this.service.delete(id, groupId);
  }
}
