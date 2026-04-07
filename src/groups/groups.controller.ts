import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { OrgContextGuard } from '../auth/guards/org-context.guard';
import { GroupsService } from './groups.service';
import { CreateGroupDto } from './dto/create-group.dto';
import { UpdateGroupDto } from './dto/update-group.dto';
import { AddGroupMemberDto, UpdateGroupMemberRoleDto } from './dto/add-group-member.dto';

interface AuthRequest {
  user: { id: string; email: string };
  orgId: string;
}

@ApiTags('groups')
@Controller('groups')
@UseGuards(SupabaseAuthGuard, OrgContextGuard)
@ApiBearerAuth('supabase-jwt')
@ApiHeader({ name: 'X-Organization-Id', required: true })
export class GroupsController {
  constructor(private readonly service: GroupsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a group within the current org (admin only)' })
  @ApiCreatedResponse({ description: 'Group created' })
  async create(@Body() dto: CreateGroupDto, @Request() req: AuthRequest) {
    return this.service.create(req.orgId, dto, req.user.id);
  }

  @Get()
  @ApiOperation({ summary: 'List all groups in the current org' })
  @ApiOkResponse({ description: 'Group list' })
  async findAll(@Request() req: AuthRequest) {
    return this.service.findAllForOrg(req.orgId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get group details' })
  @ApiOkResponse({ description: 'Group details' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findOne(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update group (admin only)' })
  @ApiOkResponse({ description: 'Group updated' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGroupDto,
    @Request() req: AuthRequest,
  ) {
    return this.service.update(id, dto, req.orgId, req.user.id);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete group (admin only, cannot delete default)' })
  @ApiOkResponse({ description: 'Group deleted' })
  async delete(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthRequest) {
    await this.service.delete(id, req.orgId, req.user.id);
    return { ok: true };
  }

  // ── Group members ─────────────────────────────────────────────────────

  @Get(':id/members')
  @ApiOperation({ summary: 'List members of a group' })
  @ApiOkResponse({ description: 'Member list' })
  async getMembers(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.getMembers(id);
  }

  @Post(':id/members')
  @ApiOperation({ summary: 'Add member to group (admin only)' })
  @ApiCreatedResponse({ description: 'Member added' })
  async addMember(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddGroupMemberDto,
    @Request() req: AuthRequest,
  ) {
    return this.service.addMember(id, dto, req.orgId, req.user.id);
  }

  @Patch(':id/members/:userId')
  @ApiOperation({ summary: 'Update group member role (admin only)' })
  @ApiOkResponse({ description: 'Role updated' })
  async updateMemberRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId') userId: string,
    @Body() dto: UpdateGroupMemberRoleDto,
    @Request() req: AuthRequest,
  ) {
    return this.service.updateMemberRole(id, userId, dto, req.orgId, req.user.id);
  }

  @Delete(':id/members/:userId')
  @ApiOperation({ summary: 'Remove member from group (admin only)' })
  @ApiOkResponse({ description: 'Member removed' })
  async removeMember(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId') userId: string,
    @Request() req: AuthRequest,
  ) {
    await this.service.removeMember(id, userId, req.orgId, req.user.id);
    return { ok: true };
  }
}
