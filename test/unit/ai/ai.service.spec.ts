import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AiService } from '../../../src/ai/ai.service';
import { AppLoggerService } from '../../../src/app-logger/app-logger.service';

// Mock the OpenAI module
jest.mock('openai', () => {
  return jest.fn().mockImplementation(() => ({
    chat: {
      completions: {
        create: jest.fn(),
      },
    },
    images: {
      generate: jest.fn(),
    },
  }));
});

import OpenAI from 'openai';

describe('AiService', () => {
  let service: AiService;
  let openaiInstance: any;
  const mockAppLogger = {
    logAiCall: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        AiService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'OPENAI_API_KEY') return 'test-key';
              if (key === 'AI_DEFAULT_MODEL') return 'gpt-4o-mini';
              if (key === 'AI_PLANNING_MODEL') return 'gpt-4o-mini';
              return undefined;
            }),
          },
        },
        { provide: AppLoggerService, useValue: mockAppLogger },
      ],
    }).compile();

    service = module.get(AiService);
    // Access the mocked OpenAI instance
    openaiInstance = (OpenAI as unknown as jest.Mock).mock.results[0]?.value;
  });

  describe('generateText', () => {
    it('returns generated text', async () => {
      openaiInstance.chat.completions.create.mockResolvedValue({
        choices: [{ message: { content: 'Generated post content' } }],
        usage: { prompt_tokens: 50, completion_tokens: 30, total_tokens: 80 },
      });

      const result = await service.generateText('system', 'user prompt');

      expect(result).toBe('Generated post content');
      expect(openaiInstance.chat.completions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gpt-4o-mini',
          temperature: 0.7,
          max_tokens: 1500,
        }),
      );
      expect(mockAppLogger.logAiCall).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'text_generation', success: true }),
      );
    });

    it('returns null on API error', async () => {
      openaiInstance.chat.completions.create.mockRejectedValue(new Error('API error'));

      const result = await service.generateText('system', 'user prompt');

      expect(result).toBeNull();
      expect(mockAppLogger.logAiCall).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'text_generation', success: false, error: 'API error' }),
      );
    });

    it('returns null when no API key', async () => {
      // Create service without API key
      const module = await Test.createTestingModule({
        providers: [
          AiService,
          {
            provide: ConfigService,
            useValue: { get: jest.fn().mockReturnValue(undefined) },
          },
          { provide: AppLoggerService, useValue: mockAppLogger },
        ],
      }).compile();

      const noKeyService = module.get(AiService);
      const result = await noKeyService.generateText('system', 'user');
      expect(result).toBeNull();
    });
  });

  describe('generateWithMessages', () => {
    it('returns generated text from chat context', async () => {
      openaiInstance.chat.completions.create.mockResolvedValue({
        choices: [{ message: { content: 'Updated content' } }],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      });

      const messages = [
        { role: 'user', content: 'Write a post' },
        { role: 'assistant', content: 'First version' },
        { role: 'user', content: 'Make it shorter' },
      ];

      const result = await service.generateWithMessages('system', messages);

      expect(result).toBe('Updated content');
      expect(mockAppLogger.logAiCall).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'chat_iteration', success: true }),
      );
    });
  });

  describe('generateStructuredJson', () => {
    it('returns parsed JSON from AI', async () => {
      openaiInstance.chat.completions.create.mockResolvedValue({
        choices: [{ message: { content: '{"posts": [{"topic": "AI", "angle": "Tips"}]}' } }],
        usage: { prompt_tokens: 200, completion_tokens: 100, total_tokens: 300 },
      });

      const result = await service.generateStructuredJson('system', 'plan topics');

      expect(result).toEqual({ posts: [{ topic: 'AI', angle: 'Tips' }] });
      expect(openaiInstance.chat.completions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          temperature: 0.5,
          max_tokens: 4000,
          response_format: { type: 'json_object' },
        }),
      );
    });

    it('returns null on invalid JSON', async () => {
      openaiInstance.chat.completions.create.mockResolvedValue({
        choices: [{ message: { content: 'not json' } }],
        usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 },
      });

      const result = await service.generateStructuredJson('system', 'plan');

      expect(result).toBeNull();
      expect(mockAppLogger.logAiCall).toHaveBeenCalledWith(
        expect.objectContaining({ success: false }),
      );
    });
  });

  describe('generateImage', () => {
    it('returns image URL', async () => {
      openaiInstance.images.generate.mockResolvedValue({
        data: [{ url: 'https://example.com/image.png' }],
      });

      const result = await service.generateImage('A beautiful landscape');

      expect(result).toEqual({ url: 'https://example.com/image.png' });
      expect(mockAppLogger.logAiCall).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'image_generation', success: true }),
      );
    });

    it('returns null when no image data', async () => {
      openaiInstance.images.generate.mockResolvedValue({ data: [] });

      const result = await service.generateImage('prompt');

      expect(result).toBeNull();
    });
  });

  describe('extractBrandFromWebsite', () => {
    it('returns brand data from website HTML', async () => {
      const brandData = {
        brandContext: { description: 'Tech company' },
        audience: { persona: 'Developers' },
      };
      openaiInstance.chat.completions.create.mockResolvedValue({
        choices: [{ message: { content: JSON.stringify(brandData) } }],
        usage: { prompt_tokens: 300, completion_tokens: 100, total_tokens: 400 },
      });

      const result = await service.extractBrandFromWebsite('<html>content</html>', 'https://example.com');

      expect(result).toEqual(brandData);
      expect(mockAppLogger.logAiCall).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'website_extraction', success: true }),
      );
    });
  });
});
