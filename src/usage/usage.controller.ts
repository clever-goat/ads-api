import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UsageService } from './usage.service';

@ApiTags('usage')
@Controller('groups/:groupId/usage')
@UseGuards(SupabaseAuthGuard)
@ApiBearerAuth('supabase-jwt')
export class UsageController {
  constructor(private readonly service: UsageService) {}

  @Get()
  @ApiOperation({ summary: 'Get usage stats for dashboard plan card' })
  async getUsage(
    @Param('groupId') groupId: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.service.getUsage(groupId, user.id);
  }
}
