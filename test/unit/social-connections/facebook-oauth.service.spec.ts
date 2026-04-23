import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BadRequestException } from '@nestjs/common';
import { FacebookOAuthService } from '../../../src/social-connections/facebook-oauth.service';

const mockFetch = jest.fn();
global.fetch = mockFetch as any;

function okJson(body: unknown) {
  return { ok: true, json: async () => body, status: 200 };
}
function errJson(message: string, status = 400) {
  return { ok: false, status, json: async () => ({ error: { message } }) };
}

async function build(config: Record<string, string>) {
  const module = await Test.createTestingModule({
    providers: [
      FacebookOAuthService,
      {
        provide: ConfigService,
        useValue: {
          get: jest.fn((key: string, fallback?: unknown) =>
            key in config ? config[key] : fallback,
          ),
        },
      },
    ],
  }).compile();
  return module.get(FacebookOAuthService);
}

describe('FacebookOAuthService', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe('exchangeLongLived', () => {
    it('throws when APP_ID / APP_SECRET are not configured', async () => {
      const service = await build({});
      await expect(service.exchangeLongLived('short-token')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('calls /oauth/access_token with the exchange params and returns the new token', async () => {
      const service = await build({
        FACEBOOK_APP_ID: 'app-id-1',
        FACEBOOK_APP_SECRET: 'secret-1',
      });
      mockFetch.mockResolvedValue(
        okJson({ access_token: 'long-token', expires_in: 5184000 }),
      );

      const result = await service.exchangeLongLived('short-token');

      const url = mockFetch.mock.calls[0][0] as string;
      expect(url).toContain('/oauth/access_token');
      expect(url).toContain('fb_exchange_token=short-token');
      expect(url).toContain('client_id=app-id-1');
      expect(url).toContain('client_secret=secret-1');
      expect(result).toEqual({ accessToken: 'long-token', expiresIn: 5184000 });
    });

    it('defaults expiresIn to 60 days when Facebook omits it', async () => {
      const service = await build({
        FACEBOOK_APP_ID: 'a',
        FACEBOOK_APP_SECRET: 'b',
      });
      mockFetch.mockResolvedValue(okJson({ access_token: 'x' }));
      const result = await service.exchangeLongLived('short');
      expect(result.expiresIn).toBe(5184000);
    });

    it('maps a Facebook error response into a BadRequestException', async () => {
      const service = await build({
        FACEBOOK_APP_ID: 'a',
        FACEBOOK_APP_SECRET: 'b',
      });
      mockFetch.mockResolvedValue(errJson('Invalid OAuth access token.', 400));

      await expect(service.exchangeLongLived('short')).rejects.toThrow(
        /Invalid OAuth access token/,
      );
    });
  });

  describe('getPages', () => {
    let service: FacebookOAuthService;

    beforeEach(async () => {
      service = await build({
        FACEBOOK_APP_ID: 'a',
        FACEBOOK_APP_SECRET: 'b',
      });
    });

    it('returns pages from /me/accounts when present (skips business path)', async () => {
      mockFetch.mockResolvedValueOnce(
        okJson({
          data: [
            { id: '1', name: 'Page One', access_token: 't1', category: 'Brand' },
            { id: '2', name: 'Page Two', access_token: 't2', category: 'Store' },
          ],
        }),
      );

      const pages = await service.getPages('user-token');

      expect(pages).toHaveLength(2);
      expect(pages[0]).toEqual({
        id: '1',
        name: 'Page One',
        accessToken: 't1',
        category: 'Brand',
      });
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('falls back to Business Portfolio when /me/accounts is empty', async () => {
      mockFetch
        .mockResolvedValueOnce(okJson({ data: [] }))
        .mockResolvedValueOnce(okJson({ data: [{ id: 'biz-1', name: 'Biz' }] }))
        .mockResolvedValueOnce(
          okJson({
            data: [
              {
                id: 'page-1',
                name: 'Biz Page',
                access_token: 'bt',
                category: 'Company',
              },
            ],
          }),
        );

      const pages = await service.getPages('user-token');

      expect(pages).toHaveLength(1);
      expect(pages[0].id).toBe('page-1');
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it('returns [] when both /me/accounts and /me/businesses come back empty', async () => {
      mockFetch
        .mockResolvedValueOnce(okJson({ data: [] }))
        .mockResolvedValueOnce(okJson({ data: [] }));
      const pages = await service.getPages('user-token');
      expect(pages).toEqual([]);
    });

    it('returns [] when business_management scope is missing (/me/businesses errors)', async () => {
      mockFetch
        .mockResolvedValueOnce(okJson({ data: [] }))
        .mockResolvedValueOnce(errJson('Insufficient permissions', 403));
      const pages = await service.getPages('user-token');
      expect(pages).toEqual([]);
    });

    it('deduplicates pages that appear in multiple business portfolios', async () => {
      const page = {
        id: 'shared-page',
        name: 'Shared',
        access_token: 'pt',
        category: 'Retail',
      };
      mockFetch
        .mockResolvedValueOnce(okJson({ data: [] }))
        .mockResolvedValueOnce(
          okJson({
            data: [
              { id: 'biz-1', name: 'Biz1' },
              { id: 'biz-2', name: 'Biz2' },
            ],
          }),
        )
        .mockResolvedValueOnce(okJson({ data: [page] }))
        .mockResolvedValueOnce(okJson({ data: [page] }));

      const pages = await service.getPages('user-token');
      expect(pages).toHaveLength(1);
      expect(pages[0].id).toBe('shared-page');
    });

    it('skips a single business whose owned_pages call fails, keeps the others', async () => {
      mockFetch
        .mockResolvedValueOnce(okJson({ data: [] }))
        .mockResolvedValueOnce(
          okJson({
            data: [
              { id: 'biz-1', name: 'Biz1' },
              { id: 'biz-2', name: 'Biz2' },
            ],
          }),
        )
        .mockResolvedValueOnce(errJson('API error', 500))
        .mockResolvedValueOnce(
          okJson({
            data: [
              {
                id: 'page-b2',
                name: 'Biz2 Page',
                access_token: 't',
                category: 'x',
              },
            ],
          }),
        );

      const pages = await service.getPages('user-token');
      expect(pages).toHaveLength(1);
      expect(pages[0].id).toBe('page-b2');
    });
  });

  describe('page cache', () => {
    let service: FacebookOAuthService;

    beforeEach(async () => {
      service = await build({ FACEBOOK_APP_ID: 'a', FACEBOOK_APP_SECRET: 'b' });
    });

    it('hands back the cached pages exactly once (consume deletes)', () => {
      const pages = [
        { id: '1', name: 'P', accessToken: 't', category: 'c' },
      ];
      const key = service.cachePagesForSelection('grp-1', pages);
      expect(key).toMatch(/^[0-9a-f]{32}$/);

      const first = service.consumeCachedPages(key);
      expect(first).toEqual({ pages, groupId: 'grp-1' });

      expect(service.consumeCachedPages(key)).toBeNull();
    });

    it('returns null for an unknown cache key', () => {
      expect(service.consumeCachedPages('not-a-real-key')).toBeNull();
    });
  });
});
