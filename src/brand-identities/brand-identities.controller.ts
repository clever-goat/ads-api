import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { BrandIdentitiesService } from './brand-identities.service';
import { UpdateBrandIdentityDto } from './dto/update-brand-identity.dto';
import { ImportWebsiteDto } from './dto/import-website.dto';

@ApiTags('brand-identities')
@Controller('groups/:groupId/brand-identities')
@UseGuards(SupabaseAuthGuard)
@ApiBearerAuth('supabase-jwt')
export class BrandIdentitiesController {
  constructor(private readonly service: BrandIdentitiesService) {}

  @Get()
  @ApiOperation({ summary: 'List brand identities for a project' })
  async findAll(@Param('groupId') groupId: string) {
    return this.service.findAllForGroup(groupId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a brand identity with score' })
  async findOne(@Param('groupId') groupId: string, @Param('id') id: string) {
    return this.service.findOne(id, groupId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update brand identity config (deep merge)' })
  @ApiResponse({ status: 200, description: 'Updated successfully, score recalculated' })
  async update(
    @Param('groupId') groupId: string,
    @Param('id') id: string,
    @Body() dto: UpdateBrandIdentityDto,
  ) {
    return this.service.update(id, groupId, dto);
  }

  @Post(':id/import-website')
  @ApiOperation({ summary: 'Import brand info from a website URL' })
  @ApiResponse({ status: 201, description: 'Website imported and config updated' })
  @ApiResponse({ status: 400, description: 'Website not reachable or AI extraction failed' })
  async importWebsite(
    @Param('groupId') groupId: string,
    @Param('id') id: string,
    @Body() dto: ImportWebsiteDto,
  ) {
    return this.service.importWebsite(id, groupId, dto.url);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a brand identity (cannot delete default)' })
  @ApiResponse({ status: 200, description: 'Deleted' })
  @ApiResponse({ status: 403, description: 'Cannot delete default brand identity' })
  async delete(@Param('groupId') groupId: string, @Param('id') id: string) {
    await this.service.delete(id, groupId);
    return { deleted: true };
  }
}
