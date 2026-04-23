import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { OrgContextGuard } from '../auth/guards/org-context.guard';
import { GroupContextGuard } from '../auth/guards/group-context.guard';
import { AnalyticsService } from './analytics.service';
import { LearningService } from './learning.service';

class SetExcludedFromLearningDto {
  @ApiProperty({ description: 'Set to true to stop using this post as a learning example.' })
  excluded!: boolean;
}

@ApiTags('analytics')
@Controller('groups/:groupId/analytics')
@UseGuards(SupabaseAuthGuard, OrgContextGuard, GroupContextGuard)
@ApiBearerAuth('supabase-jwt')
export class AnalyticsController {
  constructor(
    private readonly service: AnalyticsService,
    private readonly learning: LearningService,
  ) {}

  @Get('overview')
  @ApiOperation({ summary: 'Summary KPIs for the last N days (default 30).' })
  @ApiOkResponse({ description: 'Posts, impressions, reach, engagement rate.' })
  @ApiQuery({ name: 'days', required: false, type: Number })
  async overview(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query('days') daysQuery?: string,
  ) {
    const days = parseDays(daysQuery, 30);
    return this.service.getOverview(groupId, days);
  }

  @Get('engagement-by-day')
  @ApiOperation({ summary: 'Daily time series for charts.' })
  @ApiQuery({ name: 'days', required: false, type: Number })
  async engagementByDay(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query('days') daysQuery?: string,
  ) {
    const days = parseDays(daysQuery, 30);
    return this.service.getEngagementByDay(groupId, days);
  }

  @Get('top-posts')
  @ApiOperation({ summary: 'Top posts by engagement rate.' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'days', required: false, type: Number })
  async topPosts(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query('limit') limitQuery?: string,
    @Query('days') daysQuery?: string,
  ) {
    const limit = Math.min(20, parseDays(limitQuery, 5));
    const days = parseDays(daysQuery, 30);
    const rows = await this.service.getTopPosts(groupId, limit, days);
    return rows.map((r) => ({
      post: {
        id: r.post.id,
        contentText: r.post.contentText,
        platform: r.post.platform,
        publishedAt: r.post.publishedAt,
      },
      metrics: r.metrics,
    }));
  }

  @Get('posts/:postId')
  @ApiOperation({ summary: 'Full analytics for a single post (latest + history).' })
  async postAnalytics(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    const data = await this.service.getPostAnalytics(postId, groupId);
    if (!data) throw new NotFoundException('Post not found');
    return data;
  }

  @Get('learning')
  @ApiOperation({
    summary: 'AI Learning Loop state + top posts currently used as examples.',
  })
  @ApiQuery({ name: 'platform', required: false, type: String })
  async learningState(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query('platform') platform?: string,
  ) {
    return this.learning.getState(groupId, platform);
  }

  @Patch('posts/:postId/excluded-from-learning')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Toggle whether this post may be used as a few-shot learning example.',
  })
  @ApiBody({ type: SetExcludedFromLearningDto })
  @ApiOkResponse({ description: 'Updated.' })
  async setExcluded(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Param('postId', ParseUUIDPipe) postId: string,
    @Body() body: SetExcludedFromLearningDto,
  ) {
    await this.learning.setPostExcluded(postId, groupId, body.excluded);
    return { ok: true };
  }
}

function parseDays(input: string | undefined, fallback: number): number {
  const n = input ? parseInt(input, 10) : fallback;
  if (Number.isNaN(n) || n <= 0) return fallback;
  return Math.min(365, n);
}
