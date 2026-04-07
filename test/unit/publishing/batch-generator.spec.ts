import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { getQueueToken } from '@nestjs/bullmq';
import { BatchGeneratorService } from '../../../src/publishing/batch-generator.service';
import { Post, PostStatus } from '../../../src/posts/post.model';
import { QUEUE_GENERATE_POST } from '../../../src/publishing/publishing.constants';

describe('BatchGeneratorService', () => {
  let service: BatchGeneratorService;
  const mockPostModel = {
    findAll: jest.fn(),
  };
  const mockGenerateQueue = {
    add: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        BatchGeneratorService,
        { provide: getModelToken(Post), useValue: mockPostModel },
        { provide: getQueueToken(QUEUE_GENERATE_POST), useValue: mockGenerateQueue },
      ],
    }).compile();

    service = module.get(BatchGeneratorService);
  });

  it('queues generate jobs for due planned posts', async () => {
    const mockPosts = [
      {
        id: 'post-1',
        groupId: 'group-1',
        contentPlanId: 'plan-1',
        brandIdentityId: 'bi-1',
        platform: 'facebook',
        scheduledFor: new Date('2026-06-10T10:00:00Z'),
      },
      {
        id: 'post-2',
        groupId: 'group-1',
        contentPlanId: 'plan-1',
        brandIdentityId: 'bi-1',
        platform: 'linkedin',
        scheduledFor: new Date('2026-06-10T14:00:00Z'),
      },
    ];
    mockPostModel.findAll.mockResolvedValue(mockPosts);

    await service.handleDuePosts();

    expect(mockPostModel.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: PostStatus.PLANNED,
        }),
      }),
    );
    expect(mockGenerateQueue.add).toHaveBeenCalledTimes(2);
    expect(mockGenerateQueue.add).toHaveBeenCalledWith(
      'generate',
      expect.objectContaining({
        postId: 'post-1',
        groupId: 'group-1',
        platform: 'facebook',
      }),
      expect.objectContaining({ jobId: 'gen-post-1' }),
    );
  });

  it('does nothing when no due posts', async () => {
    mockPostModel.findAll.mockResolvedValue([]);

    await service.handleDuePosts();

    expect(mockGenerateQueue.add).not.toHaveBeenCalled();
  });
});
