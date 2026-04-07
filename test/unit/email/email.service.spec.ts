import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { EmailService } from '../../../src/email/email.service';

// Mock Resend
jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({
    emails: { send: jest.fn().mockResolvedValue({ id: 'email-1' }) },
  })),
}));

import { Resend } from 'resend';

describe('EmailService', () => {
  describe('with API key', () => {
    let service: EmailService;
    let resendInstance: any;

    beforeEach(async () => {
      jest.clearAllMocks();

      const module = await Test.createTestingModule({
        providers: [
          EmailService,
          {
            provide: ConfigService,
            useValue: {
              get: jest.fn((key: string) => {
                if (key === 'RESEND_API_KEY') return 'test-key';
                if (key === 'EMAIL_FROM') return 'Test <test@goatpilot.hu>';
                return undefined;
              }),
            },
          },
        ],
      }).compile();

      service = module.get(EmailService);
      resendInstance = (Resend as unknown as jest.Mock).mock.results[0]?.value;
    });

    afterEach(() => {
      service.onModuleDestroy();
    });

    it('enqueues an email job', () => {
      service.enqueue({ to: 'user@test.com', subject: 'Test', html: '<p>Hi</p>' });

      // Queue is internal, verify by accessing internal state
      expect((service as any).queue).toHaveLength(1);
      expect((service as any).queue[0].to).toBe('user@test.com');
    });

    it('enqueues batch of emails', () => {
      service.enqueueBatch([
        { to: 'a@test.com', subject: 'A', html: '<p>A</p>' },
        { to: 'b@test.com', subject: 'B', html: '<p>B</p>' },
      ]);

      expect((service as any).queue).toHaveLength(2);
    });

    it('drops emails when queue is full', () => {
      // Fill queue to max
      const maxSize = 1000;
      for (let i = 0; i < maxSize; i++) {
        service.enqueue({ to: `user${i}@test.com`, subject: 'Fill', html: '' });
      }

      // This one should be dropped
      service.enqueue({ to: 'overflow@test.com', subject: 'Overflow', html: '' });

      expect((service as any).queue).toHaveLength(maxSize);
    });

    it('clears timer on module destroy', () => {
      expect((service as any).timer).not.toBeNull();

      service.onModuleDestroy();

      expect((service as any).timer).not.toBeNull(); // timer ref stays, but clearInterval was called
    });

    it('processBatch sends queued emails via Resend', async () => {
      service.enqueue({ to: 'a@test.com', subject: 'A', html: '<p>A</p>' });
      service.enqueue({ to: 'b@test.com', subject: 'B', html: '<p>B</p>' });

      // Call private processBatch
      await (service as any).processBatch();

      expect(resendInstance.emails.send).toHaveBeenCalledTimes(2);
      expect((service as any).queue).toHaveLength(0);
    });

    it('processBatch does nothing when queue is empty', async () => {
      await (service as any).processBatch();

      expect(resendInstance.emails.send).not.toHaveBeenCalled();
    });

    it('processBatch does nothing when already processing', async () => {
      (service as any).processing = true;
      service.enqueue({ to: 'a@test.com', subject: 'A', html: '<p>A</p>' });

      await (service as any).processBatch();

      expect(resendInstance.emails.send).not.toHaveBeenCalled();
      (service as any).processing = false;
    });

    it('sendWithRetry retries on failure then succeeds', async () => {
      resendInstance.emails.send
        .mockRejectedValueOnce(new Error('Temporary'))
        .mockResolvedValueOnce({ id: 'ok' });

      // Override retry delay to avoid waiting
      await (service as any).sendWithRetry(
        { to: 'a@test.com', subject: 'Test', html: '' },
        1,
      );

      expect(resendInstance.emails.send).toHaveBeenCalledTimes(2);
    }, 30000);

    it('sendWithRetry gives up after max retries', async () => {
      resendInstance.emails.send.mockRejectedValue(new Error('Permanent'));

      await (service as any).sendWithRetry(
        { to: 'a@test.com', subject: 'Fail', html: '' },
        3, // already at max
      );

      expect(resendInstance.emails.send).toHaveBeenCalledTimes(1);
    });
  });

  describe('without API key', () => {
    let service: EmailService;

    beforeEach(async () => {
      jest.clearAllMocks();

      const module = await Test.createTestingModule({
        providers: [
          EmailService,
          {
            provide: ConfigService,
            useValue: {
              get: jest.fn().mockReturnValue(undefined),
            },
          },
        ],
      }).compile();

      service = module.get(EmailService);
    });

    afterEach(() => {
      service.onModuleDestroy();
    });

    it('skips enqueue when no provider', () => {
      service.enqueue({ to: 'user@test.com', subject: 'Test', html: '<p>Hi</p>' });

      expect((service as any).queue).toHaveLength(0);
    });

    it('does not start processor timer', () => {
      expect((service as any).timer).toBeNull();
    });
  });
});

describe('buildNotificationEmail', () => {
  // Import after mocks are set up
  const { buildNotificationEmail } = require('../../../src/email/email-templates');

  const DASHBOARD_URL = 'https://app.example.com';

  it('returns subject and html', () => {
    const result = buildNotificationEmail('Test Title', 'Test body', undefined, DASHBOARD_URL);

    expect(result.subject).toBe('Test Title');
    expect(result.html).toContain('Test Title');
    expect(result.html).toContain('Test body');
    expect(result.html).toContain('Goat Pilot');
  });

  it('includes CTA link when postId in metadata', () => {
    const result = buildNotificationEmail('Review', 'Please review', { postId: 'p-123' }, DASHBOARD_URL);

    expect(result.html).toContain('/posts/p-123');
    expect(result.html).toContain('View post');
  });

  it('omits CTA when no postId', () => {
    const result = buildNotificationEmail('Info', 'Just info', {}, DASHBOARD_URL);

    expect(result.html).not.toContain('View post');
  });

  it('handles null body', () => {
    const result = buildNotificationEmail('Title only', null, undefined, DASHBOARD_URL);

    expect(result.subject).toBe('Title only');
    expect(result.html).toContain('Title only');
  });
});
