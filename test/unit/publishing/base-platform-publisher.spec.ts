import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import type { Job } from 'bullmq';
import {
  BasePlatformPublisher,
  type PublishContext,
  type PublishResult,
} from '../../../src/publishing/base-platform-publisher';
import { Post, PostStatus } from '../../../src/posts/post.model';
import { Group } from '../../../src/groups/group.model';
import { AppLoggerService } from '../../../src/app-logger/app-logger.service';
import { SocialConnectionsService } from '../../../src/social-connections/social-connections.service';
import { PlatformAdapterRegistry } from '../../../src/social-connections/platform-adapters/platform-adapter.registry';
import { TokenRefreshService } from '../../../src/social-connections/token-refresh.service';
import { NotificationsService } from '../../../src/notifications/notifications.service';
import { NotificationCategory } from '../../../src/notifications/notification.model';
import type { PublishJobData } from '../../../src/publishing/publish-job.interface';

/**
 * Concrete subclass used just for testing the base flow. Records whether
 * publishToPlatform was called and lets each test override its behavior.
 */
class FakePublisher extends BasePlatformPublisher {
  protected readonly platformName = 'FakePlatform';
  public onCall: (ctx: PublishContext) => Promise<PublishResult> = async () => ({
    platformPostId: 'fake-post-id',
  });

  async publishToPlatform(ctx: PublishContext): Promise<PublishResult> {
    return this.onCall(ctx);
  }
}

describe('BasePlatformPublisher', () => {
  let publisher: FakePublisher;

  const mockPostModel = { findByPk: jest.fn(), update: jest.fn() };
  const mockGroupModel = { findByPk: jest.fn() };
  const mockAppLogger = { log: jest.fn() };
  const mockSocialConnections = {
    findConnectedByGroupAndPlatform: jest.fn(),
    findWithTokens: jest.fn(),
  };
  const mockRegistry = { get: jest.fn() };
  const mockTokenRefresh = { expire: jest.fn() };
  const mockNotifications = { send: jest.fn() };

  const jobData: PublishJobData = {
    postId: 'post-1',
    platform: 'facebook',
    groupId: 'group-1',
  } as any;

  const fakeJob = (overrides: Partial<Job<PublishJobData>> = {}): Job<PublishJobData> =>
    ({
      data: jobData,
      attemptsMade: 0,
      opts: { attempts: 3 },
      ...overrides,
    }) as unknown as Job<PublishJobData>;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockAppLogger.log.mockResolvedValue(undefined);
    mockNotifications.send.mockResolvedValue(undefined);
    mockTokenRefresh.expire.mockResolvedValue(undefined);

    const module = await Test.createTestingModule({
      providers: [
        FakePublisher,
        { provide: getModelToken(Post), useValue: mockPostModel },
        { provide: getModelToken(Group), useValue: mockGroupModel },
        { provide: AppLoggerService, useValue: mockAppLogger },
        { provide: SocialConnectionsService, useValue: mockSocialConnections },
        { provide: PlatformAdapterRegistry, useValue: mockRegistry },
        { provide: TokenRefreshService, useValue: mockTokenRefresh },
        { provide: NotificationsService, useValue: mockNotifications },
      ],
    }).compile();

    publisher = module.get(FakePublisher);
  });

  describe('process', () => {
    it('publishes and transitions the post to PUBLISHED', async () => {
      const post = { id: 'post-1', status: PostStatus.SCHEDULED, update: jest.fn() };
      mockPostModel.findByPk.mockResolvedValue(post);
      mockSocialConnections.findConnectedByGroupAndPlatform.mockResolvedValue({
        id: 'conn-1',
        externalAccountId: '123',
      });
      mockSocialConnections.findWithTokens.mockResolvedValue({ accessToken: 'tok' });

      const result = await publisher.process(fakeJob());

      expect(result.platformPostId).toBe('fake-post-id');
      expect(post.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: PostStatus.PUBLISHED,
          platformPostId: 'fake-post-id',
          publishedAt: expect.any(Date),
        }),
      );
    });

    it('short-circuits when the post is already PUBLISHED (idempotent re-run)', async () => {
      const post = { id: 'post-1', status: PostStatus.PUBLISHED, update: jest.fn() };
      mockPostModel.findByPk.mockResolvedValue(post);

      const result = await publisher.process(fakeJob());

      expect(result.platformPostId).toBe('already-published');
      expect(mockSocialConnections.findConnectedByGroupAndPlatform).not.toHaveBeenCalled();
      expect(post.update).not.toHaveBeenCalled();
    });

    it('throws when the post does not exist', async () => {
      mockPostModel.findByPk.mockResolvedValue(null);
      await expect(publisher.process(fakeJob())).rejects.toThrow(/not found/);
    });

    it('throws when no connected social account for the group+platform', async () => {
      mockPostModel.findByPk.mockResolvedValue({ id: 'post-1', status: PostStatus.SCHEDULED });
      mockSocialConnections.findConnectedByGroupAndPlatform.mockResolvedValue(null);

      await expect(publisher.process(fakeJob())).rejects.toThrow(/connect a social account/);
    });

    it('throws when the stored access token has been wiped', async () => {
      mockPostModel.findByPk.mockResolvedValue({ id: 'post-1', status: PostStatus.SCHEDULED });
      mockSocialConnections.findConnectedByGroupAndPlatform.mockResolvedValue({
        id: 'conn-1',
        externalAccountId: '123',
      });
      mockSocialConnections.findWithTokens.mockResolvedValue({ accessToken: null });

      await expect(publisher.process(fakeJob())).rejects.toThrow(/no access token/);
    });
  });

  describe('onFailed', () => {
    it('does not mark FAILED on a retryable attempt (not last, not auth)', async () => {
      mockRegistry.get.mockReturnValue({
        classifyError: () => ({ kind: 'transient' }),
      });

      publisher.onFailed(fakeJob({ attemptsMade: 1 } as any), new Error('timeout'));

      // Let any fire-and-forget promises settle
      await new Promise((r) => setImmediate(r));
      expect(mockPostModel.update).not.toHaveBeenCalled();
      expect(mockNotifications.send).not.toHaveBeenCalled();
    });

    it('marks FAILED + notifies on the final attempt', async () => {
      mockRegistry.get.mockReturnValue({ classifyError: () => ({ kind: 'transient' }) });
      mockPostModel.update.mockResolvedValue([1]);
      mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'org-1' });
      mockPostModel.findByPk.mockResolvedValue({ contentText: 'preview…' });

      publisher.onFailed(fakeJob({ attemptsMade: 3 } as any), new Error('still down'));

      await new Promise((r) => setImmediate(r));
      expect(mockPostModel.update).toHaveBeenCalledWith(
        { status: PostStatus.FAILED },
        expect.any(Object),
      );
      expect(mockNotifications.send).toHaveBeenCalledWith(
        expect.objectContaining({
          category: NotificationCategory.POST_FAILED,
          bodyVars: expect.objectContaining({ platform: 'FakePlatform' }),
        }),
      );
      // Not an auth error → no connection expire
      expect(mockTokenRefresh.expire).not.toHaveBeenCalled();
    });

    it('short-circuits retries on auth errors — marks FAILED even before last attempt', async () => {
      mockRegistry.get.mockReturnValue({ classifyError: () => ({ kind: 'auth' }) });
      mockPostModel.update.mockResolvedValue([1]);
      mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'org-1' });
      mockPostModel.findByPk.mockResolvedValue({ contentText: 'x' });
      mockSocialConnections.findConnectedByGroupAndPlatform.mockResolvedValue({
        id: 'conn-1',
      });

      publisher.onFailed(fakeJob({ attemptsMade: 1 } as any), new Error('oauth invalid'));

      await new Promise((r) => setImmediate(r));
      expect(mockPostModel.update).toHaveBeenCalled();
      expect(mockTokenRefresh.expire).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'conn-1' }),
        'publish_auth_error',
      );
      expect(mockNotifications.send).toHaveBeenCalled();
    });

    it('does not fire duplicate POST_FAILED notifications when the row was already FAILED', async () => {
      mockRegistry.get.mockReturnValue({ classifyError: () => ({ kind: 'permanent' }) });
      // Guarded UPDATE returns 0 affected rows — row already in FAILED/PUBLISHED.
      mockPostModel.update.mockResolvedValue([0]);

      publisher.onFailed(fakeJob({ attemptsMade: 3 } as any), new Error('gone'));

      await new Promise((r) => setImmediate(r));
      expect(mockNotifications.send).not.toHaveBeenCalled();
      expect(mockTokenRefresh.expire).not.toHaveBeenCalled();
    });

    it('swallows group-lookup failure without crashing the worker callback', async () => {
      mockRegistry.get.mockReturnValue({ classifyError: () => ({ kind: 'permanent' }) });
      mockPostModel.update.mockResolvedValue([1]);
      mockGroupModel.findByPk.mockResolvedValue(null);

      publisher.onFailed(fakeJob({ attemptsMade: 3 } as any), new Error('x'));
      await new Promise((r) => setImmediate(r));

      expect(mockNotifications.send).not.toHaveBeenCalled();
    });

    it('survives when the adapter has no entry for this platform (classified=undefined)', async () => {
      mockRegistry.get.mockReturnValue(undefined);
      mockPostModel.update.mockResolvedValue([1]);
      mockGroupModel.findByPk.mockResolvedValue({ organizationId: 'org-1' });
      mockPostModel.findByPk.mockResolvedValue({ contentText: 'x' });

      // Last attempt → terminal regardless of classification
      publisher.onFailed(fakeJob({ attemptsMade: 3 } as any), new Error('boom'));
      await new Promise((r) => setImmediate(r));

      expect(mockPostModel.update).toHaveBeenCalled();
      expect(mockNotifications.send).toHaveBeenCalled();
    });
  });
});
