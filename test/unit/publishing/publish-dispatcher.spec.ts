import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { PublishDispatcher } from '../../../src/publishing/publish-dispatcher.service';
import {
  QUEUE_FACEBOOK_PUBLISH,
  QUEUE_LINKEDIN_PUBLISH,
} from '../../../src/publishing/publishing.constants';

describe('PublishDispatcher', () => {
  let dispatcher: PublishDispatcher;
  const mockFacebookQueue = { add: jest.fn() };
  const mockLinkedinQueue = { add: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        PublishDispatcher,
        { provide: getQueueToken(QUEUE_FACEBOOK_PUBLISH), useValue: mockFacebookQueue },
        { provide: getQueueToken(QUEUE_LINKEDIN_PUBLISH), useValue: mockLinkedinQueue },
      ],
    }).compile();

    dispatcher = module.get(PublishDispatcher);
  });

  it('dispatches facebook post to facebook queue', async () => {
    await dispatcher.dispatch('post-1', 'group-1', 'facebook');

    expect(mockFacebookQueue.add).toHaveBeenCalledWith(
      'publish',
      { postId: 'post-1', groupId: 'group-1', platform: 'facebook' },
      expect.objectContaining({ jobId: 'publish-post-1-facebook' }),
    );
    expect(mockLinkedinQueue.add).not.toHaveBeenCalled();
  });

  it('dispatches linkedin post to linkedin queue', async () => {
    await dispatcher.dispatch('post-2', 'group-1', 'linkedin');

    expect(mockLinkedinQueue.add).toHaveBeenCalledWith(
      'publish',
      { postId: 'post-2', groupId: 'group-1', platform: 'linkedin' },
      expect.objectContaining({ jobId: 'publish-post-2-linkedin' }),
    );
    expect(mockFacebookQueue.add).not.toHaveBeenCalled();
  });

  it('passes delay option for scheduled posts', async () => {
    await dispatcher.dispatch('post-3', 'group-1', 'facebook', 60000);

    expect(mockFacebookQueue.add).toHaveBeenCalledWith(
      'publish',
      expect.any(Object),
      expect.objectContaining({ delay: 60000 }),
    );
  });

  it('does not dispatch for unknown platform', async () => {
    await dispatcher.dispatch('post-4', 'group-1', 'tiktok');

    expect(mockFacebookQueue.add).not.toHaveBeenCalled();
    expect(mockLinkedinQueue.add).not.toHaveBeenCalled();
  });
});
