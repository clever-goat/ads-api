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
import { OrgRoleGuard } from '../auth/guards/org-role.guard';
import { RequireRole } from '../auth/decorators/require-role.decorator';
import { OrgRole } from './organization-member.model';
import { OrganizationsService } from './organizations.service';
import { CreateOrganizationDto } from './dto/create-organization.dto';
import { InviteMemberDto } from './dto/invite-member.dto';
import { UpdateMemberRoleDto } from './dto/update-member-role.dto';
import { UpdateOrganizationDto } from './dto/update-organization.dto';

interface AuthRequest {
  user: { id: string; email: string };
  orgId: string;
}

@ApiTags('organizations')
@Controller('organizations')
@UseGuards(SupabaseAuthGuard)
@ApiBearerAuth('supabase-jwt')
export class OrganizationsController {
  constructor(private readonly service: OrganizationsService) {}

  @Post()
  @ApiOperation({ summary: 'Create organization (called on first registration)' })
  @ApiCreatedResponse({ description: 'Organization created, caller becomes org_admin' })
  async create(@Body() dto: CreateOrganizationDto, @Request() req: AuthRequest) {
    return this.service.create(dto, req.user.id, req.user.email);
  }

  @Get('me')
  @ApiOperation({ summary: 'List organizations the current user belongs to' })
  @ApiOkResponse({ description: 'Organization list' })
  async myOrgs(@Request() req: AuthRequest) {
    return this.service.findMyOrgs(req.user.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update organization (name, type, logo — org_admin only)' })
  @ApiOkResponse({ description: 'Organization updated' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOrganizationDto,
    @Request() req: AuthRequest,
  ) {
    return this.service.update(id, dto, req.user.id);
  }

  @Get(':id/members')
  @UseGuards(OrgContextGuard, OrgRoleGuard)
  @ApiHeader({ name: 'X-Organization-Id', required: false })
  @ApiOperation({ summary: 'List members of an organization' })
  @ApiOkResponse({ description: 'Member list' })
  async getMembers(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.getMembers(id);
  }

  @Post(':id/invites')
  @UseGuards(OrgContextGuard, OrgRoleGuard)
  @RequireRole(OrgRole.ORG_ADMIN)
  @ApiHeader({ name: 'X-Organization-Id', required: false })
  @ApiOperation({ summary: 'Invite a user to the organization by email' })
  @ApiCreatedResponse({ description: 'Invite sent' })
  async invite(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InviteMemberDto,
    @Request() req: AuthRequest,
  ) {
    return this.service.invite(id, dto, req.user.id, req.user.email);
  }

  @Patch(':id/members/:userId')
  @UseGuards(OrgContextGuard, OrgRoleGuard)
  @RequireRole(OrgRole.ORG_ADMIN)
  @ApiHeader({ name: 'X-Organization-Id', required: false })
  @ApiOperation({ summary: 'Update member role (org_admin only)' })
  @ApiOkResponse({ description: 'Role updated' })
  async updateRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId') userId: string,
    @Body() dto: UpdateMemberRoleDto,
    @Request() req: AuthRequest,
  ) {
    return this.service.updateMemberRole(id, userId, dto, req.user.id);
  }

  @Delete(':id/members/:userId')
  @UseGuards(OrgContextGuard, OrgRoleGuard)
  @RequireRole(OrgRole.ORG_ADMIN)
  @ApiHeader({ name: 'X-Organization-Id', required: false })
  @ApiOperation({ summary: 'Remove member from organization (org_admin only)' })
  @ApiOkResponse({ description: 'Member removed' })
  async removeMember(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId') userId: string,
    @Request() req: AuthRequest,
  ) {
    return this.service.removeMember(id, userId, req.user.id);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete organization (org_admin only)' })
  @ApiOkResponse({ description: 'Organization deleted' })
  async deleteOrganization(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthRequest,
  ) {
    return this.service.deleteOrganization(id, req.user.id);
  }
}
