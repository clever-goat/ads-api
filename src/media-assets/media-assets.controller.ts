import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { MediaAssetsService } from './media-assets.service';
import { GenerateImageDto } from './dto/generate-image.dto';

@ApiTags('media-assets')
@Controller('groups/:groupId/media')
@UseGuards(SupabaseAuthGuard)
@ApiBearerAuth('supabase-jwt')
export class MediaAssetsController {
  constructor(private readonly service: MediaAssetsService) {}

  @Get()
  @ApiOperation({ summary: 'List media assets for a project' })
  async findAll(@Param('groupId') groupId: string) {
    return this.service.findAll(groupId);
  }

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

  @Post('upload')
  @ApiOperation({ summary: 'Upload an image file' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file'))
  async upload(
    @Param('groupId') groupId: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: { id: string; email: string },
  ) {
    if (!file) {
      throw new BadRequestException('Nincs fájl csatolva. Használd a "file" mező nevet.');
    }
    return this.service.upload(groupId, file, user.id);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a media asset' })
  async delete(
    @Param('groupId') groupId: string,
    @Param('id') id: string,
  ) {
    return this.service.delete(id, groupId);
  }
}
