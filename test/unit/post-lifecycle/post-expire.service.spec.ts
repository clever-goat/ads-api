import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/sequelize';
import { PostExpireService } from '../../../src/post-lifecycle/post-expire.service';
import { Post, PostStatus } from '../../../src/posts/post.model';
import { PostRevision, ChangeType } from '../../../src/posts/post-revision.model';
import { AppLoggerService } from '../../../src/app-logger/app-logger.service';

describe('PostExpireService', () => {
  const mockPostModel = { findAll: jest.fn(), update: jest.fn() };
  const mockRevisionModel = { bulkCreate: jest.fn() };
  const mockAppLogger = { log: jest.fn() };

  const origAppRole = process.env.APP_ROLE;

  async function buildService(ttlDays: number | undefined = 30) {
    const configValues: Record<string, unknown> = {};
    if (ttlDays !== undefined) configValues.POST_NEEDS_REVIEW_EXPIRE_DAYS = ttlDays;

    const mockConfig = {
      get: jest.fn((key: string, fallback?: unknown) =>
        key in configValues ? configValues[key] : fallback,
      ),
    };

    const module = await Test.createTestingModule({
      providers: [
        PostExpireService,
        { provide: getModelToken(Post), useValue: mockPostModel },
        { provide: getModelToken(PostRevision), useValue: mockRevisionModel },
        { provide: ConfigService, useValue: mockConfig },
        { provide: AppLoggerService, useValue: mockAppLogger },
      ],
    }).compile();

    return module.get(PostExpireService);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.APP_ROLE = 'worker';
    mockAppLogger.log.mockResolvedValue(undefined);
  });

  afterEach(() => {
    if (origAppRole === undefined) delete process.env.APP_ROLE;
    else process.env.APP_ROLE = origAppRole;
  });

  it('no-ops when not running in the worker process', async () => {
    process.env.APP_ROLE = 'api';
    const service = await buildService();
    await service.handleExpire();
    expect(mockPostModel.findAll).not.toHaveBeenCalled();
    expect(mockPostModel.update).not.toHaveBeenCalled();
  });

  it('does nothing when no stale posts exist', async () => {
    const service = await buildService();
    mockPostModel.findAll.mockResolvedValue([]);

    await service.handleExpire();

    expect(mockPostModel.update).not.toHaveBeenCalled();
    expect(mockRevisionModel.bulkCreate).not.toHaveBeenCalled();
  });

  it('flips stale posts to canceled and writes one revision per flipped row', async () => {
    const service = await buildService(30);

    const stale = [
      { id: 'p1', status: PostStatus.NEEDS_REVIEW },
      { id: 'p2', status: PostStatus.NEEDS_REVIEW },
    ];
    mockPostModel.findAll
      .mockResolvedValueOnce(stale)     // first findAll — stale pickup
      .mockResolvedValueOnce([          // second findAll — rows that actually flipped
        { id: 'p1' },
        { id: 'p2' },
      ])
      .mockResolvedValueOnce([]);       // third iteration — nothing left

    mockPostModel.update.mockResolvedValue([2]);

    await service.handleExpire();

    // Update should target the ids with the needs_review guard
    const updateCall = mockPostModel.update.mock.calls[0];
    expect(updateCall[0]).toEqual({ status: PostStatus.CANCELED });
    expect(updateCall[1].where.status).toBe(PostStatus.NEEDS_REVIEW);

    // One revision per row flipped, with the auto_expired cascade marker
    expect(mockRevisionModel.bulkCreate).toHaveBeenCalledWith([
      expect.objectContaining({
        postId: 'p1',
        changeType: ChangeType.APPROVAL_EVENT,
        diff: expect.objectContaining({ cascade: 'auto_expired' }),
        editorUserId: null,
      }),
      expect.objectContaining({
        postId: 'p2',
        changeType: ChangeType.APPROVAL_EVENT,
        diff: expect.objectContaining({ cascade: 'auto_expired' }),
        editorUserId: null,
      }),
    ]);
  });

  it('uses the configured TTL when computing the cutoff', async () => {
    const service = await buildService(7);
    mockPostModel.findAll.mockResolvedValue([]);

    await service.handleExpire();

    const call = mockPostModel.findAll.mock.calls[0][0];
    const cutoffSymbol = Object.getOwnPropertySymbols(call.where.updatedAt)[0];
    const cutoff: Date = call.where.updatedAt[cutoffSymbol];
    const ageDays = (Date.now() - cutoff.getTime()) / (24 * 60 * 60 * 1000);
    // Should be 7 days ± a few seconds
    expect(ageDays).toBeGreaterThan(6.99);
    expect(ageDays).toBeLessThan(7.01);
  });

  it('stops looping when an update flips zero rows (concurrent approvals race)', async () => {
    const service = await buildService(30);
    mockPostModel.findAll.mockResolvedValue([
      { id: 'p1', status: PostStatus.NEEDS_REVIEW },
    ]);
    // All the rows we picked were approved by a user between our find and
    // our update — update returns [0]. We should break, not re-query forever.
    mockPostModel.update.mockResolvedValue([0]);

    await service.handleExpire();

    expect(mockPostModel.findAll).toHaveBeenCalledTimes(1);
    expect(mockRevisionModel.bulkCreate).not.toHaveBeenCalled();
  });

  it('falls back to the default TTL when the env var is unset', async () => {
    const service = await buildService(undefined);
    mockPostModel.findAll.mockResolvedValue([]);

    await service.handleExpire();

    const call = mockPostModel.findAll.mock.calls[0][0];
    const cutoffSymbol = Object.getOwnPropertySymbols(call.where.updatedAt)[0];
    const cutoff: Date = call.where.updatedAt[cutoffSymbol];
    const ageDays = (Date.now() - cutoff.getTime()) / (24 * 60 * 60 * 1000);
    expect(ageDays).toBeGreaterThan(29.99);
    expect(ageDays).toBeLessThan(30.01);
  });
});
