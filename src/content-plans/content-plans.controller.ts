import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ContentPlansService } from './content-plans.service';
import { CreateContentPlanDto } from './dto/create-content-plan.dto';
import { UpdateContentPlanDto } from './dto/update-content-plan.dto';

@ApiTags('content-plans')
@Controller('groups/:groupId/content-plans')
@UseGuards(SupabaseAuthGuard)
@ApiBearerAuth('supabase-jwt')
export class ContentPlansController {
  constructor(private readonly service: ContentPlansService) {}

  @Get()
  @ApiOperation({ summary: 'List content plans for a project' })
  async findAll(@Param('groupId') groupId: string) {
    return this.service.findAll(groupId);
  }

  @Get(':id/delete-info')
  @ApiOperation({ summary: 'Get info before deleting (unpublished post count)' })
  async deleteInfo(@Param('groupId') groupId: string, @Param('id') id: string) {
    return this.service.getDeleteInfo(id, groupId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a content plan' })
  async findOne(@Param('groupId') groupId: string, @Param('id') id: string) {
    return this.service.findOne(id, groupId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new content plan' })
  @ApiResponse({ status: 201, description: 'Content plan created with AI-planned calendar' })
  async create(
    @Param('groupId') groupId: string,
    @Body() dto: CreateContentPlanDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.service.create(groupId, dto, user.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a content plan' })
  async update(
    @Param('groupId') groupId: string,
    @Param('id') id: string,
    @Body() dto: UpdateContentPlanDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.service.update(id, groupId, dto, user.id);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a content plan (cannot delete internal)' })
  @ApiResponse({ status: 200, description: 'Deleted' })
  @ApiResponse({ status: 400, description: 'Cannot delete internal plan' })
  async delete(@Param('groupId') groupId: string, @Param('id') id: string) {
    await this.service.delete(id, groupId);
    return { deleted: true };
  }
}
