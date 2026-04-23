import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';

export interface FacebookPage {
  id: string;
  name: string;
  accessToken: string;
  category: string;
}

interface FacebookTokenResponse {
  access_token: string;
  token_type: string;
  expires_in?: number;
}

interface FacebookAccountsResponse {
  data: Array<{
    id: string;
    name: string;
    access_token: string;
    category: string;
  }>;
}

interface FacebookBusinessesResponse {
  data: Array<{
    id: string;
    name: string;
  }>;
}

/**
 * Facebook Graph API interactions for the JS SDK flow.
 *
 * The frontend uses FB.login() (JavaScript SDK) which returns a short-lived
 * User Access Token directly. This service handles:
 * - Short-lived → long-lived token exchange
 * - Page list retrieval (personal pages + Business Portfolio pages)
 * - Temporary page cache for the multi-page selection step
 */
@Injectable()
export class FacebookOAuthService {
  private readonly logger = new Logger(FacebookOAuthService.name);

  private readonly appId: string;
  private readonly appSecret: string;
  private readonly graphApiBase = 'https://graph.facebook.com/v22.0';

  // Temporary page list cache after token exchange (before user picks a page).
  private readonly pendingPages = new Map<
    string,
    { pages: FacebookPage[]; groupId: string; createdAt: Date }
  >();

  constructor(private readonly config: ConfigService) {
    this.appId = this.config.get<string>('FACEBOOK_APP_ID', '');
    this.appSecret = this.config.get<string>('FACEBOOK_APP_SECRET', '');

    if (!this.appId || !this.appSecret) {
      this.logger.warn(
        'FACEBOOK_APP_ID or FACEBOOK_APP_SECRET not set — Facebook token exchange will not work',
      );
    }
  }

  /**
   * Exchange a short-lived User Access Token (from FB.login) for a
   * long-lived one (~60 days).
   */
  async exchangeLongLived(
    shortLivedToken: string,
  ): Promise<{ accessToken: string; expiresIn: number }> {
    if (!this.appId || !this.appSecret) {
      throw new BadRequestException(
        'Facebook is not configured. Set FACEBOOK_APP_ID and FACEBOOK_APP_SECRET in .env.',
      );
    }

    const result = await this.graphApiFetch<FacebookTokenResponse>(
      '/oauth/access_token',
      {
        grant_type: 'fb_exchange_token',
        client_id: this.appId,
        client_secret: this.appSecret,
        fb_exchange_token: shortLivedToken,
      },
    );

    return {
      accessToken: result.access_token,
      expiresIn: result.expires_in ?? 5184000, // default 60 days
    };
  }

  /**
   * Fetch the list of Facebook Pages the user can manage.
   *
   * Two strategies (tried in order):
   * 1. GET /me/accounts — returns Pages directly linked to the user's profile
   * 2. GET /me/businesses → /{business}/owned_pages — returns Pages under
   *    Business Portfolios (Meta Business Suite). Most business users have
   *    their Pages here, not on their personal profile.
   *
   * Each Page comes with its own Page Access Token.
   */
  async getPages(userAccessToken: string): Promise<FacebookPage[]> {
    // Strategy 1: direct /me/accounts
    const directPages = await this.fetchDirectPages(userAccessToken);
    if (directPages.length > 0) {
      this.logger.log(`Found ${directPages.length} page(s) via /me/accounts`);
      return directPages;
    }

    // Strategy 2: Business Portfolio pages
    this.logger.log(
      '/me/accounts returned 0 pages — trying Business Portfolio path',
    );
    const businessPages = await this.fetchBusinessPages(userAccessToken);
    if (businessPages.length > 0) {
      this.logger.log(
        `Found ${businessPages.length} page(s) via Business Portfolio`,
      );
      return businessPages;
    }

    this.logger.warn(
      'No Facebook Pages found via either /me/accounts or Business Portfolio',
    );
    return [];
  }

  /**
   * Store pages temporarily so the user can pick one (multi-page case).
   */
  cachePagesForSelection(groupId: string, pages: FacebookPage[]): string {
    const cacheKey = randomBytes(16).toString('hex');
    this.pendingPages.set(cacheKey, {
      pages,
      groupId,
      createdAt: new Date(),
    });
    this.cleanupStaleEntries();
    return cacheKey;
  }

  /**
   * Retrieve cached pages and remove from cache (one-time use).
   */
  consumeCachedPages(
    cacheKey: string,
  ): { pages: FacebookPage[]; groupId: string } | null {
    const entry = this.pendingPages.get(cacheKey);
    if (!entry) return null;
    this.pendingPages.delete(cacheKey);
    return { pages: entry.pages, groupId: entry.groupId };
  }

  // ── Page fetching strategies ────────────────────────────

  /**
   * Strategy 1: GET /me/accounts — Pages directly on the user's profile.
   */
  private async fetchDirectPages(token: string): Promise<FacebookPage[]> {
    const response = await this.graphApiFetch<FacebookAccountsResponse>(
      '/me/accounts',
      { access_token: token, fields: 'id,name,access_token,category' },
    );

    if (!response.data || !Array.isArray(response.data)) return [];
    return response.data.map((p) => ({
      id: p.id,
      name: p.name,
      accessToken: p.access_token,
      category: p.category,
    }));
  }

  /**
   * Strategy 2: GET /me/businesses → for each business, GET /{id}/owned_pages.
   * Requires the `business_management` scope.
   */
  private async fetchBusinessPages(token: string): Promise<FacebookPage[]> {
    let businesses: FacebookBusinessesResponse;
    try {
      businesses = await this.graphApiFetch<FacebookBusinessesResponse>(
        '/me/businesses',
        { access_token: token },
      );
    } catch {
      // business_management scope not granted — can't query businesses
      this.logger.warn(
        'Cannot query /me/businesses — business_management scope may not be granted',
      );
      return [];
    }

    if (!businesses.data || businesses.data.length === 0) return [];

    const allPages: FacebookPage[] = [];

    for (const biz of businesses.data) {
      try {
        const pages = await this.graphApiFetch<FacebookAccountsResponse>(
          `/${biz.id}/owned_pages`,
          {
            access_token: token,
            fields: 'id,name,access_token,category',
          },
        );

        if (pages.data && Array.isArray(pages.data)) {
          for (const p of pages.data) {
            // Deduplicate (a page could appear in multiple businesses)
            if (!allPages.some((existing) => existing.id === p.id)) {
              allPages.push({
                id: p.id,
                name: p.name,
                accessToken: p.access_token,
                category: p.category,
              });
            }
          }
        }
      } catch (err) {
        this.logger.warn(
          `Failed to fetch pages for business ${biz.id} (${biz.name}): ${(err as Error).message}`,
        );
      }
    }

    return allPages;
  }

  // ── Internal helpers ────────────────────────────────────

  private async graphApiFetch<T>(
    path: string,
    params: Record<string, string>,
  ): Promise<T> {
    const url = `${this.graphApiBase}${path}?${new URLSearchParams(params).toString()}`;

    const response = await fetch(url);
    const body = (await response.json()) as Record<string, unknown>;

    if (!response.ok) {
      const fbError = body?.error as Record<string, unknown> | undefined;
      const errorMsg =
        (fbError?.message as string | undefined) ?? `HTTP ${response.status}`;
      this.logger.error(`Facebook Graph API error: ${errorMsg}`);
      throw new BadRequestException(`Facebook API error: ${errorMsg}`);
    }

    return body as T;
  }

  private cleanupStaleEntries(): void {
    const cutoff = Date.now() - 10 * 60 * 1000; // 10 min
    for (const [key, entry] of this.pendingPages.entries()) {
      if (entry.createdAt.getTime() < cutoff) {
        this.pendingPages.delete(key);
      }
    }
  }
}
