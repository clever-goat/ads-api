import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { PostCascadeService } from '../../../src/content-plans/post-cascade.service';
import { Post, PostStatus } from '../../../src/posts/post.model';
import {
  PostRevision,
  ChangeType,
} from '../../../src/posts/post-revision.model';

describe('PostCascadeService', () => {
  let service: PostCascadeService;

  const mockPostModel = {
    destroy: jest.fn(),
    update: jest.fn(),
    findAll: jest.fn(),
  };
  const mockRevisionModel = { bulkCreate: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockRevisionModel.bulkCreate.mockResolvedValue([]);

    const module = await Test.createTestingModule({
      providers: [
        PostCascadeService,
        { provide: getModelToken(Post), useValue: mockPostModel },
        { provide: getModelToken(PostRevision), useValue: mockRevisionModel },
      ],
    }).compile();

    service = module.get(PostCascadeService);
  });

  describe('deletePostsByIds', () => {
    it('is a no-op for an empty list (no destroy, no revisions)', async () => {
      const result = await service.deletePostsByIds([], 'reason');
      expect(result).toBe(0);
      expect(mockPostModel.destroy).not.toHaveBeenCalled();
      expect(mockRevisionModel.bulkCreate).not.toHaveBeenCalled();
    });

    it('writes a farewell revision for each post, then hard-deletes', async () => {
      mockPostModel.destroy.mockResolvedValue(2);
      const result = await service.deletePostsByIds(['p1', 'p2'], 'campaign_deleted', 'user-1');

      // Revisions come first — destroy after — so the audit trail survives the delete.
      expect(mockRevisionModel.bulkCreate).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            postId: 'p1',
            changeType: ChangeType.AUTO_FIX,
            diff: { cascade: 'deleted', reason: 'campaign_deleted' },
            editorUserId: 'user-1',
          }),
          expect.objectContaining({ postId: 'p2', editorUserId: 'user-1' }),
        ],
        expect.any(Object),
      );
      expect(mockPostModel.destroy).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: expect.any(Object) } }),
      );
      expect(result).toBe(2);
    });

    it('defaults editorUserId to null when not provided', async () => {
      mockPostModel.destroy.mockResolvedValue(1);
      await service.deletePostsByIds(['p1'], 'reason');

      expect(mockRevisionModel.bulkCreate).toHaveBeenCalledWith(
        [expect.objectContaining({ editorUserId: null })],
        expect.any(Object),
      );
    });
  });

  describe('cancelPostsByIds', () => {
    it('is a no-op for an empty list', async () => {
      const result = await service.cancelPostsByIds([], 'reason');
      expect(result).toBe(0);
      expect(mockPostModel.update).not.toHaveBeenCalled();
      expect(mockPostModel.findAll).not.toHaveBeenCalled();
    });

    it('snapshots previous status, flips to CANCELED, writes revisions', async () => {
      const posts = [
        { id: 'p1', status: PostStatus.NEEDS_REVIEW },
        { id: 'p2', status: PostStatus.SCHEDULED },
      ];
      mockPostModel.findAll.mockResolvedValue(posts);
      mockPostModel.update.mockResolvedValue([2]);

      const count = await service.cancelPostsByIds(
        ['p1', 'p2'],
        'campaign_paused',
        'user-1',
      );

      expect(mockPostModel.update).toHaveBeenCalledWith(
        { status: PostStatus.CANCELED },
        expect.any(Object),
      );
      expect(mockRevisionModel.bulkCreate).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            postId: 'p1',
            snapshot: { previousStatus: PostStatus.NEEDS_REVIEW },
            diff: expect.objectContaining({
              cascade: 'canceled',
              reason: 'campaign_paused',
              previousStatus: PostStatus.NEEDS_REVIEW,
            }),
          }),
          expect.objectContaining({
            postId: 'p2',
            diff: expect.objectContaining({ previousStatus: PostStatus.SCHEDULED }),
          }),
        ],
        expect.any(Object),
      );
      expect(count).toBe(2);
    });
  });

  describe('nullifyContentPlanId', () => {
    it('is a no-op for an empty list', async () => {
      const result = await service.nullifyContentPlanId([], 'reason');
      expect(result).toBe(0);
      expect(mockPostModel.update).not.toHaveBeenCalled();
    });

    it('unlinks contentPlanId on each post and writes audit revisions', async () => {
      mockPostModel.update.mockResolvedValue([3]);
      const count = await service.nullifyContentPlanId(
        ['p1', 'p2', 'p3'],
        'campaign_deleted',
      );

      expect(mockPostModel.update).toHaveBeenCalledWith(
        { contentPlanId: null },
        expect.any(Object),
      );
      expect(mockRevisionModel.bulkCreate).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            postId: 'p1',
            diff: { cascade: 'nullified_content_plan', reason: 'campaign_deleted' },
          }),
          expect.objectContaining({ postId: 'p2' }),
          expect.objectContaining({ postId: 'p3' }),
        ],
        expect.any(Object),
      );
      expect(count).toBe(3);
    });
  });

  describe('resetPostsToPlanned', () => {
    it('returns 0 when there are no draft/needs_review posts', async () => {
      mockPostModel.findAll.mockResolvedValue([]);
      const result = await service.resetPostsToPlanned('cp-1', 'reason');
      expect(result).toBe(0);
      expect(mockPostModel.update).not.toHaveBeenCalled();
    });

    it('flips draft/needs_review to planned, clears content/generatedAt, writes regenerate revisions', async () => {
      const targets = [
        { id: 'p1', status: PostStatus.DRAFT, contentText: 'old draft' },
        { id: 'p2', status: PostStatus.NEEDS_REVIEW, contentText: 'under review' },
      ];
      mockPostModel.findAll.mockResolvedValue(targets);
      mockPostModel.update.mockResolvedValue([2]);

      const result = await service.resetPostsToPlanned(
        'cp-1',
        'rules_changed',
        'user-1',
      );

      // Query was scoped to the right contentPlanId AND status whitelist
      const findCall = mockPostModel.findAll.mock.calls[0][0];
      expect(findCall.where.contentPlanId).toBe('cp-1');
      expect(findCall.where.status).toBeDefined();

      // Update nulls out the generated content so the worker re-generates
      expect(mockPostModel.update).toHaveBeenCalledWith(
        { status: PostStatus.PLANNED, contentText: null, generatedAt: null },
        expect.any(Object),
      );

      expect(mockRevisionModel.bulkCreate).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            postId: 'p1',
            changeType: ChangeType.REGENERATED,
            snapshot: { previousStatus: PostStatus.DRAFT, previousContent: 'old draft' },
            diff: expect.objectContaining({
              cascade: 'reset_to_planned',
              reason: 'rules_changed',
            }),
          }),
          expect.objectContaining({
            postId: 'p2',
            snapshot: expect.objectContaining({ previousStatus: PostStatus.NEEDS_REVIEW }),
          }),
        ],
        expect.any(Object),
      );
      expect(result).toBe(2);
    });
  });
});
