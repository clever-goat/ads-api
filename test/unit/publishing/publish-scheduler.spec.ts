import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { PublishScheduler } from '../../../src/publishing/publish-scheduler.service';
import { PublishDispatcher } from '../../../src/publishing/publish-dispatcher.service';
import { Post } from '../../../src/posts/post.model';

describe('PublishScheduler', () => {
  let scheduler: PublishScheduler;
  const mockPostModel = { findAll: jest.fn() };
  const mockDispatcher = { dispatch: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        PublishScheduler,
        { provide: getModelToken(Post), useValue: mockPostModel },
        { provide: PublishDispatcher, useValue: mockDispatcher },
      ],
    }).compile();

    scheduler = module.get(PublishScheduler);
  });

  it('dispatches due scheduled posts', async () => {
    const mockPosts = [
      { id: 'p1', groupId: 'g1', platform: 'facebook', update: jest.fn() },
      { id: 'p2', groupId: 'g1', platform: 'linkedin', update: jest.fn() },
    ];
    mockPostModel.findAll.mockResolvedValue(mockPosts);

    await scheduler.handleScheduledPosts();

    expect(mockPostModel.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 100 }),
    );
    expect(mockPosts[0].update).toHaveBeenCalledWith({ status: 'approved' });
    expect(mockPosts[1].update).toHaveBeenCalledWith({ status: 'approved' });
    expect(mockDispatcher.dispatch).toHaveBeenCalledWith('p1', 'g1', 'facebook');
    expect(mockDispatcher.dispatch).toHaveBeenCalledWith('p2', 'g1', 'linkedin');
  });

  it('does nothing when no posts are due', async () => {
    mockPostModel.findAll.mockResolvedValue([]);

    await scheduler.handleScheduledPosts();

    expect(mockDispatcher.dispatch).not.toHaveBeenCalled();
  });
});
