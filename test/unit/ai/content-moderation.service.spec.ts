import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContentModerationService } from '../../../src/ai/content-moderation.service';
import { AppLoggerService } from '../../../src/app-logger/app-logger.service';

jest.mock('openai', () => {
  return jest.fn().mockImplementation(() => ({
    moderations: { create: jest.fn() },
  }));
});

import OpenAI from 'openai';

function makeResponse(overrides: {
  flagged?: boolean;
  categories?: Record<string, boolean>;
  scores?: Record<string, number>;
}) {
  return {
    results: [
      {
        flagged: overrides.flagged ?? false,
        categories: overrides.categories ?? {},
        category_scores: overrides.scores ?? {},
      },
    ],
  };
}

describe('ContentModerationService', () => {
  let service: ContentModerationService;
  let openaiInstance: any;
  const mockAppLogger = { log: jest.fn().mockResolvedValue(undefined) };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        ContentModerationService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => (key === 'OPENAI_API_KEY' ? 'test-key' : undefined)),
          },
        },
        { provide: AppLoggerService, useValue: mockAppLogger },
      ],
    }).compile();

    service = module.get(ContentModerationService);
    openaiInstance = (OpenAI as unknown as jest.Mock).mock.results[0]?.value;
  });

  describe('check', () => {
    it('returns not-flagged for safe content', async () => {
      openaiInstance.moderations.create.mockResolvedValue(
        makeResponse({ flagged: false, categories: {} }),
      );

      const result = await service.check('Buy our coffee, it tastes great!', {
        source: 'post_generate',
      });

      expect(result.flagged).toBe(false);
      expect(result.blocked).toBe(false);
      expect(result.flaggedCategories).toEqual([]);
      expect(result.blockedCategories).toEqual([]);
    });

    it('returns flagged + blocked for a hard-block category', async () => {
      openaiInstance.moderations.create.mockResolvedValue(
        makeResponse({
          flagged: true,
          categories: { 'sexual/minors': true },
          scores: { 'sexual/minors': 0.95 },
        }),
      );

      const result = await service.check('bad input', { source: 'post_generate' });

      expect(result.flagged).toBe(true);
      expect(result.blocked).toBe(true);
      expect(result.blockedCategories).toContain('sexual/minors');
      expect(result.scores['sexual/minors']).toBe(0.95);
    });

    it('returns flagged but NOT blocked for a soft category (e.g. harassment)', async () => {
      openaiInstance.moderations.create.mockResolvedValue(
        makeResponse({
          flagged: true,
          categories: { harassment: true },
        }),
      );

      const result = await service.check('rude words', { source: 'post_generate' });

      expect(result.flagged).toBe(true);
      expect(result.blocked).toBe(false); // harassment alone isn't a hard-block
      expect(result.flaggedCategories).toEqual(['harassment']);
      expect(result.blockedCategories).toEqual([]);
    });

    it('classifies each hard-block category correctly', async () => {
      for (const cat of [
        'sexual/minors',
        'self-harm/instructions',
        'violence/graphic',
        'harassment/threatening',
        'hate/threatening',
        'illicit/violent',
      ]) {
        openaiInstance.moderations.create.mockResolvedValueOnce(
          makeResponse({ flagged: true, categories: { [cat]: true } }),
        );
        const result = await service.check('x', { source: 'post_generate' });
        expect(result.blocked).toBe(true);
        expect(result.blockedCategories).toContain(cat);
      }
    });

    it('logs the check when flagged (triage signal)', async () => {
      openaiInstance.moderations.create.mockResolvedValue(
        makeResponse({ flagged: true, categories: { harassment: true } }),
      );

      await service.check('xxxxxxxx', {
        source: 'post_chat',
        groupId: 'g-1',
        userId: 'u-1',
      });

      expect(mockAppLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          module: 'moderation',
          action: 'flagged',
          level: 'info',
          groupId: 'g-1',
          data: expect.objectContaining({
            source: 'post_chat',
            flaggedCategories: ['harassment'],
          }),
        }),
      );
    });

    it('escalates the log level to warn when blocked', async () => {
      openaiInstance.moderations.create.mockResolvedValue(
        makeResponse({ flagged: true, categories: { 'sexual/minors': true } }),
      );

      await service.check('x', { source: 'post_generate', userId: 'u' });

      expect(mockAppLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'blocked', level: 'warn' }),
      );
    });

    it('does not log when content is clean (no noise)', async () => {
      openaiInstance.moderations.create.mockResolvedValue(
        makeResponse({ flagged: false }),
      );
      await service.check('hello world', { source: 'post_generate' });
      expect(mockAppLogger.log).not.toHaveBeenCalled();
    });

    it('fails open when the API throws (moderation outage must not kill the product)', async () => {
      openaiInstance.moderations.create.mockRejectedValue(new Error('timeout'));

      const result = await service.check('x', { source: 'post_generate' });

      expect(result.flagged).toBe(false);
      expect(result.blocked).toBe(false);
      expect(mockAppLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'error', level: 'error' }),
      );
    });

    it('short-circuits on empty input (no API call)', async () => {
      const result = await service.check('', { source: 'post_generate' });
      expect(result.blocked).toBe(false);
      expect(openaiInstance.moderations.create).not.toHaveBeenCalled();
    });

    it('short-circuits on whitespace-only input', async () => {
      const result = await service.check('   \n\t  ', { source: 'post_generate' });
      expect(openaiInstance.moderations.create).not.toHaveBeenCalled();
      expect(result.blocked).toBe(false);
    });

    it('truncates long input to 4000 chars before sending to the API', async () => {
      openaiInstance.moderations.create.mockResolvedValue(makeResponse({ flagged: false }));
      const long = 'a'.repeat(10_000);

      await service.check(long, { source: 'post_generate' });

      const call = openaiInstance.moderations.create.mock.calls[0][0];
      expect(call.input.length).toBe(4000);
    });
  });

  describe('assertInputSafe', () => {
    it('throws BadRequestException when content is blocked', async () => {
      openaiInstance.moderations.create.mockResolvedValue(
        makeResponse({ flagged: true, categories: { 'sexual/minors': true } }),
      );

      await expect(
        service.assertInputSafe('x', { source: 'post_generate' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('exposes the CONTENT_BLOCKED error code + categories for API consumers', async () => {
      openaiInstance.moderations.create.mockResolvedValue(
        makeResponse({
          flagged: true,
          categories: { 'self-harm/instructions': true },
        }),
      );

      const err = await service
        .assertInputSafe('x', { source: 'post_generate' })
        .catch((e: BadRequestException) => e);

      expect(err).toBeInstanceOf(BadRequestException);
      const body = (err as BadRequestException).getResponse() as Record<string, unknown>;
      expect(body.code).toBe('CONTENT_BLOCKED');
      expect(body.categories).toContain('self-harm/instructions');
    });

    it('does NOT throw for soft-flagged content (lets the caller continue)', async () => {
      openaiInstance.moderations.create.mockResolvedValue(
        makeResponse({ flagged: true, categories: { harassment: true } }),
      );

      await expect(
        service.assertInputSafe('x', { source: 'post_generate' }),
      ).resolves.toMatchObject({ flagged: true, blocked: false });
    });

    it('does NOT throw for clean content', async () => {
      openaiInstance.moderations.create.mockResolvedValue(makeResponse({ flagged: false }));
      await expect(
        service.assertInputSafe('clean', { source: 'post_generate' }),
      ).resolves.toMatchObject({ flagged: false });
    });
  });

  describe('no-API-key fallback', () => {
    let noKeyService: ContentModerationService;

    beforeEach(async () => {
      const module = await Test.createTestingModule({
        providers: [
          ContentModerationService,
          {
            provide: ConfigService,
            useValue: { get: jest.fn().mockReturnValue(undefined) },
          },
          { provide: AppLoggerService, useValue: mockAppLogger },
        ],
      }).compile();
      noKeyService = module.get(ContentModerationService);
    });

    it('fails open when the OpenAI client never initialized', async () => {
      const result = await noKeyService.check('x', { source: 'post_generate' });
      expect(result.flagged).toBe(false);
      expect(result.blocked).toBe(false);
    });

    it('assertInputSafe never throws without an API key', async () => {
      await expect(
        noKeyService.assertInputSafe('x', { source: 'post_generate' }),
      ).resolves.toMatchObject({ blocked: false });
    });
  });
});
