import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { SocialConnectionsService } from './social-connections.service';
import { SocialConnectionResponseDto } from './dto/social-connection-response.dto';
import { FacebookOAuthService } from './facebook-oauth.service';

@ApiTags('social-connections')
@Controller('groups/:groupId/social-connections')
@UseGuards(SupabaseAuthGuard)
@ApiBearerAuth('supabase-jwt')
export class SocialConnectionsController {
  private readonly logger = new Logger(SocialConnectionsController.name);

  constructor(
    private readonly service: SocialConnectionsService,
    private readonly facebookOAuth: FacebookOAuthService,
  ) {}

  // ── CRUD ────────────────────────────────────────────────

  @Get()
  @ApiOperation({ summary: 'List social connections for a group' })
  @ApiResponse({ status: 200, type: [SocialConnectionResponseDto] })
  async findAll(@Param('groupId') groupId: string) {
    return this.service.findAll(groupId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a social connection' })
  @ApiResponse({ status: 200, type: SocialConnectionResponseDto })
  @ApiResponse({ status: 404, description: 'Not found' })
  async findOne(@Param('groupId') groupId: string, @Param('id') id: string) {
    return this.service.findOne(id, groupId);
  }

  @Post(':id/disconnect')
  @ApiOperation({
    summary: 'Disconnect a social connection (wipe tokens, keep record)',
  })
  @ApiResponse({ status: 200, type: SocialConnectionResponseDto })
  @ApiResponse({ status: 404, description: 'Not found' })
  async disconnect(@Param('groupId') groupId: string, @Param('id') id: string) {
    return this.service.disconnect(id, groupId);
  }

  @Get(':id/health')
  @ApiOperation({ summary: 'Run a health check on a social connection' })
  @ApiResponse({ status: 200, type: SocialConnectionResponseDto })
  @ApiResponse({ status: 404, description: 'Not found' })
  async healthCheck(
    @Param('groupId') groupId: string,
    @Param('id') id: string,
  ) {
    return this.service.healthCheck(id, groupId);
  }

  // ── Facebook JS SDK flow ────────────────────────────────
  //
  // The frontend uses the Facebook JavaScript SDK (FB.login) which handles
  // the popup natively. After the user authorizes, the SDK returns a
  // short-lived User Access Token directly to the frontend JS callback.
  //
  // The frontend sends that token here. We:
  //   1. Exchange it for a long-lived token (60 days)
  //   2. Fetch the user's Pages (GET /me/accounts)
  //   3. Return the page list so the frontend can let the user pick
  //   4. Or auto-connect if there's only one page

  @Post('connect-with-token')
  @ApiOperation({
    summary: 'Connect Facebook using a token from the JS SDK (FB.login)',
  })
  @ApiResponse({
    status: 200,
    description: 'Returns page list or auto-connected result',
  })
  async connectWithToken(
    @Param('groupId') groupId: string,
    @Body() body: { accessToken: string },
  ) {
    if (!body.accessToken) {
      throw new BadRequestException('accessToken is required');
    }

    // 1. Exchange short-lived → long-lived user token
    const { accessToken: longLivedToken, expiresIn } =
      await this.facebookOAuth.exchangeLongLived(body.accessToken);

    // 2. Fetch pages
    const pages = await this.facebookOAuth.getPages(longLivedToken);

    if (pages.length === 0) {
      throw new BadRequestException(
        'Nem található Facebook Page a fiókodhoz. Győződj meg róla, hogy admin vagy legalább egy oldalon.',
      );
    }

    if (pages.length === 1) {
      // Auto-connect the single page
      const page = pages[0];
      const expiresAt = new Date(Date.now() + expiresIn * 1000);

      const connection = await this.service.create(groupId, {
        platform: 'facebook',
        externalAccountId: page.id,
        externalAccountName: page.name,
        accessToken: page.accessToken,
        tokenExpiresAt: expiresAt.toISOString(),
        scopes: [
          'pages_show_list',
          'pages_manage_posts',
          'pages_read_engagement',
        ],
      });

      return { type: 'connected' as const, connection };
    }

    // Multiple pages → return list for the user to pick
    return {
      type: 'pick_page' as const,
      pages: pages.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
      })),
      // Store the full page data (with tokens) server-side for the select step
      _pagesToken: this.facebookOAuth.cachePagesForSelection(groupId, pages),
    };
  }

  @Post('select-page')
  @ApiOperation({ summary: 'Select a Facebook Page to connect (multi-page)' })
  @ApiResponse({ status: 201, type: SocialConnectionResponseDto })
  async selectPage(
    @Param('groupId') groupId: string,
    @Body() body: { cacheKey: string; pageId: string },
  ) {
    const cached = this.facebookOAuth.consumeCachedPages(body.cacheKey);
    if (!cached) {
      throw new BadRequestException(
        'A kiválasztás lejárt. Próbáld újra a csatlakozást.',
      );
    }

    const page = cached.pages.find((p) => p.id === body.pageId);
    if (!page) {
      throw new BadRequestException(
        `Page ${body.pageId} not found in the cached page list.`,
      );
    }

    return this.service.create(groupId, {
      platform: 'facebook',
      externalAccountId: page.id,
      externalAccountName: page.name,
      accessToken: page.accessToken,
      scopes: [
        'pages_show_list',
        'pages_manage_posts',
        'pages_read_engagement',
      ],
    });
  }
}
