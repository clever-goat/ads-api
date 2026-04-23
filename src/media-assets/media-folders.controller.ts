import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { MediaFoldersService } from './media-folders.service';
import { CreateMediaFolderDto } from './dto/create-media-folder.dto';
import { RenameMediaFolderDto } from './dto/rename-media-folder.dto';

@ApiTags('media-folders')
@Controller('groups/:groupId/media-folders')
@UseGuards(SupabaseAuthGuard)
@ApiBearerAuth('supabase-jwt')
export class MediaFoldersController {
  constructor(private readonly service: MediaFoldersService) {}

  @Get()
  @ApiOperation({ summary: 'List all media folders (with file count)' })
  async findAll(@Param('groupId') groupId: string) {
    return this.service.findAll(groupId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a media folder' })
  @ApiResponse({ status: 201, description: 'Folder created' })
  @ApiResponse({ status: 400, description: 'Duplicate name' })
  async create(
    @Param('groupId') groupId: string,
    @Body() dto: CreateMediaFolderDto,
  ) {
    return this.service.create(groupId, dto.name);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Rename a media folder' })
  @ApiResponse({ status: 200, description: 'Folder renamed' })
  @ApiResponse({ status: 400, description: 'Duplicate name' })
  @ApiResponse({ status: 404, description: 'Folder not found' })
  async rename(
    @Param('groupId') groupId: string,
    @Param('id') id: string,
    @Body() dto: RenameMediaFolderDto,
  ) {
    return this.service.rename(id, groupId, dto.name);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Delete a folder (files move to root, not deleted)',
  })
  @ApiResponse({ status: 200, description: 'Folder deleted' })
  @ApiResponse({ status: 404, description: 'Folder not found' })
  async delete(@Param('groupId') groupId: string, @Param('id') id: string) {
    await this.service.delete(id, groupId);
    return { deleted: true };
  }
}
