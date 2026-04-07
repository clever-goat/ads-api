import { Body, Controller, Get, Param, Patch, Put, Query, Request, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { OrgContextGuard } from '../auth/guards/org-context.guard';
import { NotificationsService } from './notifications.service';
import { UpdatePreferencesDto } from './dto/update-preferences.dto';

@ApiTags('notifications')
@Controller('notifications')
@UseGuards(SupabaseAuthGuard, OrgContextGuard)
@ApiBearerAuth('supabase-jwt')
@ApiHeader({ name: 'X-Organization-Id', required: true })
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'List notifications for current user in org (paginated)' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOkResponse({ description: 'Paginated notification list' })
  async list(
    @Request() req,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const p = Math.max(1, parseInt(page ?? '1', 10) || 1);
    const l = Math.min(50, Math.max(1, parseInt(limit ?? '25', 10) || 25));
    const { rows, count } = await this.notificationsService.findByOrg(
      req.orgId,
      req.user.id,
      p,
      l,
    );
    return {
      notifications: rows,
      total: count,
      page: p,
      limit: l,
    };
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Get unread notification count' })
  @ApiOkResponse({ description: 'Unread count' })
  async unreadCount(@Request() req) {
    const count = await this.notificationsService.unreadCount(req.orgId, req.user.id);
    return { count };
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark a notification as read' })
  @ApiOkResponse({ description: 'Marked as read' })
  async markAsRead(@Param('id') id: string, @Request() req) {
    await this.notificationsService.markAsRead(id, req.user.id);
    return { ok: true };
  }

  @Patch('read-all')
  @ApiOperation({ summary: 'Mark all notifications as read' })
  @ApiOkResponse({ description: 'All marked as read' })
  async markAllAsRead(@Request() req) {
    await this.notificationsService.markAllAsRead(req.orgId, req.user.id);
    return { ok: true };
  }

  @Get('preferences')
  @ApiOperation({ summary: 'Get notification preferences for current user' })
  @ApiOkResponse({ description: 'User notification preferences' })
  async getPreferences(@Request() req) {
    const preferences = await this.notificationsService.getPreferences(req.orgId, req.user.id);
    return { preferences };
  }

  @Put('preferences')
  @ApiOperation({ summary: 'Update notification preferences' })
  @ApiOkResponse({ description: 'Preferences updated' })
  async updatePreferences(@Request() req, @Body() dto: UpdatePreferencesDto) {
    const preferences = await this.notificationsService.updatePreferences(req.orgId, req.user.id, dto);
    return { preferences };
  }

  @Get('locale')
  @ApiOperation({ summary: 'Get user locale for notifications/emails' })
  @ApiOkResponse({ description: 'User locale' })
  async getLocale(@Request() req) {
    const locale = await this.notificationsService.getUserLocale(req.orgId, req.user.id);
    return { locale };
  }

  @Put('locale')
  @ApiOperation({ summary: 'Set user locale for notifications/emails' })
  @ApiOkResponse({ description: 'Locale updated' })
  async updateLocale(@Request() req, @Body() body: { locale: string }) {
    await this.notificationsService.updateLocale(req.orgId, req.user.id, body.locale);
    return { locale: body.locale };
  }
}
