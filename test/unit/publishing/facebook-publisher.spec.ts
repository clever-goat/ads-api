import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { FacebookPublisher } from '../../../src/publishing/workers/facebook-publisher';
import { Post } from '../../../src/posts/post.model';
import { Group } from '../../../src/groups/group.model';
import { AppLoggerService } from '../../../src/app-logger/app-logger.service';
import { SocialConnectionsService } from '../../../src/social-connections/social-connections.service';
import { PlatformAdapterRegistry } from '../../../src/social-connections/platform-adapters/platform-adapter.registry';
import { TokenRefreshService } from '../../../src/social-connections/token-refresh.service';
import { NotificationsService } from '../../../src/notifications/notifications.service';
import type { PublishContext } from '../../../src/publishing/base-platform-publisher';

// Mock global fetch
const mockFetch = jest.fn();
global.fetch = mockFetch;

describe('FacebookPublisher', () => {
  let publisher: FacebookPublisher;

  const mockPostModel = { findByPk: jest.fn(), update: jest.fn() };
  const mockGroupModel = { findByPk: jest.fn() };
  const mockAppLogger = { log: jest.fn() };
  const mockSocialConnections = {
    findConnectedByGroupAndPlatform: jest.fn(),
    findWithTokens: jest.fn(),
  };
  const mockAdapterRegistry = { get: jest.fn(), platforms: jest.fn() };
  const mockTokenRefresh = { expire: jest.fn() };
  const mockNotifications = { send: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        FacebookPublisher,
        { provide: getModelToken(Post), useValue: mockPostModel },
        { provide: getModelToken(Group), useValue: mockGroupModel },
        { provide: AppLoggerService, useValue: mockAppLogger },
        { provide: SocialConnectionsService, useValue: mockSocialConnections },
        { provide: PlatformAdapterRegistry, useValue: mockAdapterRegistry },
        { provide: TokenRefreshService, useValue: mockTokenRefresh },
        { provide: NotificationsService, useValue: mockNotifications },
      ],
    }).compile();

    publisher = module.get(FacebookPublisher);
  });

  const makeCtx = (overrides: Partial<PublishContext> = {}): PublishContext => ({
    post: {
      id: 'post-1',
      contentText: 'Hello from Goat Pilot!',
      mediaAssetId: null,
      mediaAsset: null,
    } as any,
    accessToken: 'page-access-token-123',
    externalAccountId: '123456789',
    ...overrides,
  });

  it('publishes a text-only post to /{page-id}/feed', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ id: '123456789_987654321' }),
    });

    const result = await publisher.publishToPlatform(makeCtx());

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/123456789/feed'),
      expect.objectContaining({ method: 'POST' }),
    );
    expect(result.platformPostId).toBe('123456789_987654321');
  });

  it('publishes an image post to /{page-id}/photos', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ id: '123456789_111222333' }),
    });

    const ctx = makeCtx({
      post: {
        id: 'post-2',
        contentText: 'Post with image',
        mediaAssetId: 'media-1',
        mediaAsset: { url: 'https://cdn.example.com/image.png' },
      } as any,
    });

    const result = await publisher.publishToPlatform(ctx);

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/123456789/photos'),
      expect.objectContaining({ method: 'POST' }),
    );
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string) as Record<string, string>;
    expect(body.url).toBe('https://cdn.example.com/image.png');
    expect(result.platformPostId).toBe('123456789_111222333');
  });

  it('throws on Facebook API error', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: 'Invalid access token', code: 190 } }),
    });

    await expect(publisher.publishToPlatform(makeCtx())).rejects.toThrow(
      'Facebook API error (non-retryable)',
    );
  });

  it('throws retryable error for server errors', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: { message: 'Internal server error', code: 2 } }),
    });

    await expect(publisher.publishToPlatform(makeCtx())).rejects.toThrow(
      'Facebook API error: Internal server error',
    );
  });

  it('throws when post has no content text', async () => {
    const ctx = makeCtx({
      post: { id: 'post-empty', contentText: null, mediaAssetId: null, mediaAsset: null } as any,
    });

    await expect(publisher.publishToPlatform(ctx)).rejects.toThrow(
      'has no content text',
    );
  });
});
