import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PostsService } from './posts.service';
import { GeneratePostDto } from './dto/generate-post.dto';
import { ChatMessageDto } from './dto/chat-message.dto';
import { UpdatePostDto } from './dto/update-post.dto';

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

  @Get(':id')
  @ApiOperation({ summary: 'Get a post with revisions' })
  async findOne(@Param('groupId') groupId: string, @Param('id') id: string) {
    return this.service.findOne(id, groupId);
  }

  @Post('generate')
  @ApiOperation({ summary: 'Generate a new post with AI' })
  @ApiResponse({ status: 201, description: 'Post generated as draft' })
  @ApiResponse({ status: 400, description: 'Rate limit or validation error' })
  async generate(
    @Param('groupId') groupId: string,
    @Body() dto: GeneratePostDto,
    @CurrentUser() user: { id: string; email: string },
  ) {
    return this.service.generate(groupId, dto, user.id);
  }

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
