import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PostsService } from './posts.service';
import { GeneratePostDto } from './dto/generate-post.dto';
import { ChatMessageDto } from './dto/chat-message.dto';
import { UpdatePostDto } from './dto/update-post.dto';
import {
  containsPublicInterest,
  matchedPublicInterestKeywords,
} from './public-interest-detector';

@ApiTags('posts')
@Controller('groups/:groupId/posts')
@UseGuards(SupabaseAuthGuard)
@ApiBearerAuth('supabase-jwt')
export class PostsController {
  constructor(private readonly service: PostsService) {}

  @Get()
  @ApiOperation({ summary: 'List posts for a project' })
  async findAll(@Param('groupId') groupId: string) {
    return this.service.findAllForGroup(groupId);
  }

  @Get('public-interest-check')
  @ApiOperation({
    summary: 'Check if a prompt touches a public-interest topic',
    description:
      'Client-side pre-flight for AI Act Art. 50(4) disclosure. If the prompt ' +
      'matches any public-interest keyword (politics, public health, etc.), ' +
      'the UI shows a disclosure confirm dialog before generating the post.',
  })
  @ApiQuery({ name: 'text', type: String })
  @ApiResponse({
    status: 200,
    description: 'Returns whether the text matches + which keywords triggered it.',
  })
  async publicInterestCheck(
    @Param('groupId') _groupId: string,
    @Query('text') text: string,
  ) {
    const keywords = matchedPublicInterestKeywords(text);
    return {
      publicInterest: containsPublicInterest(text),
      matchedKeywords: keywords,
    };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a post with revisions' })
  async findOne(@Param('groupId') groupId: string, @Param('id') id: string) {
    return this.service.findOne(id, groupId);
  }

  // AI generation is expensive — cap both burst and sustained rate. The
  // tier-based monthly post cap (BillingService.checkCanGenerate) prevents
  // slow-burn abuse; throttle prevents a hot loop from spending hundreds
  // of dollars in seconds before the monthly counter catches up.
  @Throttle({ short: { ttl: 60_000, limit: 5 }, medium: { ttl: 3600_000, limit: 60 } })
  @Post('generate')
  @ApiOperation({ summary: 'Generate a new post with AI' })
  @ApiResponse({ status: 201, description: 'Post generated as draft' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async generate(
    @Param('groupId') groupId: string,
    @Body() dto: GeneratePostDto,
    @CurrentUser() user: { id: string; email: string },
  ) {
    return this.service.generate(groupId, dto, user.id);
  }

  @Throttle({ short: { ttl: 60_000, limit: 20 }, medium: { ttl: 3600_000, limit: 200 } })
  @Post(':id/chat')
  @ApiOperation({ summary: 'Send a chat message to iterate on a post' })
  @ApiResponse({ status: 201, description: 'Post updated with new content' })
  async chat(
    @Param('groupId') groupId: string,
    @Param('id') id: string,
    @Body() dto: ChatMessageDto,
    @CurrentUser() user: { id: string; email: string },
  ) {
    return this.service.chat(id, groupId, dto, user.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a post (content, status, schedule)' })
  @ApiResponse({ status: 200, description: 'Post updated' })
  async update(
    @Param('groupId') groupId: string,
    @Param('id') id: string,
    @Body() dto: UpdatePostDto,
    @CurrentUser() user: { id: string; email: string },
  ) {
    return this.service.update(id, groupId, dto, user.id);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a draft post' })
  @ApiResponse({ status: 200, description: 'Post deleted' })
  async delete(
    @Param('groupId') groupId: string,
    @Param('id') id: string,
  ) {
    return this.service.delete(id, groupId);
  }
}
