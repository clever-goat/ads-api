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

    it('strips <script> and <style> blocks before sending the HTML to the model', async () => {
      const brandData = { brandContext: { description: 'x' } };
      openaiInstance.chat.completions.create.mockResolvedValue({
        choices: [{ message: { content: JSON.stringify(brandData) } }],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      });

      const html = '<html><script>alert(1)</script>Body text<style>a{}</style></html>';
      await service.extractBrandFromWebsite(html, 'https://example.com');

      const userMsg = openaiInstance.chat.completions.create.mock.calls[0][0].messages[1]
        .content as string;
      expect(userMsg).not.toContain('alert(1)');
      expect(userMsg).not.toContain('{}');
      expect(userMsg).toContain('Body text');
    });

    it('strips markdown fences from the JSON response before parsing', async () => {
      const brandData = { brandContext: { description: 'fenced' } };
      openaiInstance.chat.completions.create.mockResolvedValue({
        choices: [{ message: { content: '```json\n' + JSON.stringify(brandData) + '\n```' } }],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      });

      const result = await service.extractBrandFromWebsite('<html>x</html>', 'https://x.io');
      expect(result).toEqual(brandData);
    });

    it('returns null when the model response is empty', async () => {
      openaiInstance.chat.completions.create.mockResolvedValue({
        choices: [{ message: { content: '' } }],
        usage: { prompt_tokens: 100, completion_tokens: 0, total_tokens: 100 },
      });

      const result = await service.extractBrandFromWebsite('<html>x</html>', 'https://x.io');
      expect(result).toBeNull();
    });

    it('returns null when service has no client (missing API key)', async () => {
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

      const noKey = module.get(AiService);
      const result = await noKey.extractBrandFromWebsite('<html>x</html>', 'https://x.io');
      expect(result).toBeNull();
    });
  });

  describe('generateWithMessages / generateStructuredJson / generateImage (no-key fallback)', () => {
    let noKey: AiService;

    beforeEach(async () => {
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
      noKey = module.get(AiService);
    });

    it('generateWithMessages returns null when the client is absent', async () => {
      expect(await noKey.generateWithMessages('sys', [])).toBeNull();
    });

    it('generateStructuredJson returns null when the client is absent', async () => {
      expect(await noKey.generateStructuredJson('sys', 'u')).toBeNull();
    });

    it('generateImage returns null when the client is absent', async () => {
      expect(await noKey.generateImage('prompt')).toBeNull();
    });
  });

  describe('cost calculation', () => {
    it('uses model-specific pricing when available', async () => {
      openaiInstance.chat.completions.create.mockResolvedValue({
        choices: [{ message: { content: 'x' } }],
        usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000, total_tokens: 2_000_000 },
      });

      await service.generateText('sys', 'u');

      const logCall = mockAppLogger.logAiCall.mock.calls[0][0];
      // gpt-4o-mini: 0.15 input + 0.60 output per 1M → $0.75 at 1M each
      expect(logCall.cost).toBeCloseTo(0.75, 2);
    });

    it('falls back to gpt-4o-mini pricing for an unknown model', async () => {
      // Swap config to an unmapped model
      const module = await Test.createTestingModule({
        providers: [
          AiService,
          {
            provide: ConfigService,
            useValue: {
              get: jest.fn((key: string) => {
                if (key === 'OPENAI_API_KEY') return 'k';
                if (key === 'AI_DEFAULT_MODEL') return 'mystery-model-x';
                return undefined;
              }),
            },
          },
          { provide: AppLoggerService, useValue: mockAppLogger },
        ],
      }).compile();
      const odd = module.get(AiService);
      const oddInstance = (OpenAI as unknown as jest.Mock).mock.results.at(-1)?.value;
      oddInstance.chat.completions.create.mockResolvedValue({
        choices: [{ message: { content: 'x' } }],
        usage: { prompt_tokens: 1_000_000, completion_tokens: 0, total_tokens: 1_000_000 },
      });

      await odd.generateText('sys', 'u');
      const logCall = mockAppLogger.logAiCall.mock.calls.at(-1)?.[0];
      // Falls back to gpt-4o-mini: 0.15 for 1M input tokens → $0.15
      expect(logCall.cost).toBeCloseTo(0.15, 2);
    });
  });
});
