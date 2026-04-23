import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { UsersService } from './users.service';
import { UserExportService } from './user-export.service';

interface AuthRequest {
  user: { id: string; email: string };
}

interface DeleteSelfDto {
  reason?: string;
}

@ApiTags('users')
@Controller('users')
@UseGuards(SupabaseAuthGuard)
@ApiBearerAuth('supabase-jwt')
export class UsersController {
  constructor(
    private readonly service: UsersService,
    private readonly exportService: UserExportService,
  ) {}

  @Delete('me')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Request account deletion (GDPR 17. cikk). 30-day grace period.',
  })
  @ApiOkResponse({
    description: 'Deletion scheduled. Returns the hard-delete timestamp.',
  })
  async deleteMe(
    @Request() req: AuthRequest,
    @Body() dto: DeleteSelfDto = {},
  ) {
    return this.service.requestDeletion(
      req.user.id,
      req.user.email ?? null,
      dto.reason ?? null,
    );
  }

  @Post('me/exports')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Queue a data export (GDPR 20. cikk). User is notified when ready; file kept 30 days.',
  })
  @ApiCreatedResponse({
    description: 'Export queued. Poll GET /users/me/exports for status.',
  })
  async requestExport(@Request() req: AuthRequest) {
    const row = await this.exportService.requestExport(req.user.id);
    return {
      id: row.id,
      status: row.status,
      requestedAt: row.requestedAt,
    };
  }

  @Get('me/exports')
  @ApiOperation({ summary: 'List my data exports (max 20 most recent).' })
  @ApiOkResponse({ description: 'Array of export records with status + expiry.' })
  async listExports(@Request() req: AuthRequest) {
    const rows = await this.exportService.listMine(req.user.id);
    return rows.map((r) => ({
      id: r.id,
      status: r.status,
      requestedAt: r.requestedAt,
      completedAt: r.completedAt,
      expiresAt: r.expiresAt,
      fileSize: r.fileSize,
      error: r.error,
    }));
  }

  @Get('me/exports/:id/download')
  @ApiOperation({
    summary: 'Get a short-lived signed URL for downloading a ready export.',
  })
  @ApiOkResponse({ description: 'Signed Supabase Storage URL + TTL.' })
  async downloadExport(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthRequest,
  ) {
    return this.exportService.getDownloadUrl(id, req.user.id);
  }

  @Delete('me/exports/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a stored export file.' })
  async deleteExport(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthRequest,
  ) {
    await this.exportService.deleteExport(id, req.user.id);
  }
}
