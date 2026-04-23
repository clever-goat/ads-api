import * as fs from 'fs';
import { AppLoggerService } from '../../../src/app-logger/app-logger.service';

jest.mock('fs', () => ({
  existsSync: jest.fn().mockReturnValue(true),
  mkdirSync: jest.fn(),
  appendFile: jest.fn((_path, _data, cb) => cb?.()),
}));

describe('AppLoggerService', () => {
  let service: AppLoggerService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AppLoggerService();
  });

  describe('constructor', () => {
    it('creates logs directory if it does not exist', () => {
      (fs.existsSync as jest.Mock).mockReturnValueOnce(false);
      new AppLoggerService();

      expect(fs.mkdirSync).toHaveBeenCalledWith(
        expect.stringContaining('logs'),
        { recursive: true },
      );
    });

    it('skips mkdir if directory already exists', () => {
      (fs.existsSync as jest.Mock).mockReturnValueOnce(true);
      new AppLoggerService();

      expect(fs.mkdirSync).not.toHaveBeenCalled();
    });
  });

  describe('log', () => {
    it('writes JSON line to module-specific file', async () => {
      await service.log({
        module: 'billing',
        action: 'check_limit',
        groupId: 'g-1',
        userId: 'u-1',
        durationMs: 42,
        data: { tier: 'free' },
      });

      expect(fs.appendFile).toHaveBeenCalledTimes(1);
      const [filePath, content] = (fs.appendFile as unknown as jest.Mock).mock.calls[0];
      expect(filePath).toContain('billing.jsonl');

      const parsed = JSON.parse(content.trim());
      expect(parsed.module).toBe('billing');
      expect(parsed.action).toBe('check_limit');
      expect(parsed.level).toBe('info');
      expect(parsed.groupId).toBe('g-1');
      expect(parsed.durationMs).toBe(42);
      expect(parsed.tier).toBe('free');
      expect(parsed.timestamp).toBeDefined();
    });

    it('defaults level to info and nulls optional fields', async () => {
      await service.log({ module: 'test', action: 'ping' });

      const content = (fs.appendFile as unknown as jest.Mock).mock.calls[0][1];
      const parsed = JSON.parse(content.trim());
      expect(parsed.level).toBe('info');
      expect(parsed.groupId).toBeNull();
      expect(parsed.userId).toBeNull();
      expect(parsed.durationMs).toBeNull();
    });

    it('does not throw on fs error', async () => {
      (fs.appendFile as unknown as jest.Mock).mockImplementationOnce(() => {
        throw new Error('disk full');
      });

      await expect(service.log({ module: 'test', action: 'fail' })).resolves.toBeUndefined();
    });
  });

  describe('logAiCall', () => {
    it('logs successful AI call with token details', async () => {
      await service.logAiCall({
        action: 'text_generation',
        model: 'gpt-4o-mini',
        promptTokens: 100,
        completionTokens: 50,
        totalTokens: 150,
        cost: 0.001,
        durationMs: 800,
        groupId: 'g-1',
        userId: 'u-1',
        prompt: 'Write a post',
        success: true,
      });

      const content = (fs.appendFile as unknown as jest.Mock).mock.calls[0][1];
      const parsed = JSON.parse(content.trim());
      expect(parsed.module).toBe('ai');
      expect(parsed.action).toBe('text_generation');
      expect(parsed.level).toBe('info');
      expect(parsed.model).toBe('gpt-4o-mini');
      expect(parsed.promptTokens).toBe(100);
      expect(parsed.cost).toBe(0.001);
      expect(parsed.success).toBe(true);
      expect(parsed.error).toBeUndefined();
    });

    it('logs failed AI call with error', async () => {
      await service.logAiCall({
        action: 'image_generation',
        model: 'dall-e-3',
        durationMs: 1200,
        success: false,
        error: 'Rate limit exceeded',
      });

      const content = (fs.appendFile as unknown as jest.Mock).mock.calls[0][1];
      const parsed = JSON.parse(content.trim());
      expect(parsed.level).toBe('error');
      expect(parsed.success).toBe(false);
      expect(parsed.error).toBe('Rate limit exceeded');
    });

    it('truncates long prompts to 500 chars', async () => {
      // Use a word + space sequence so the truncated string doesn't trip the
      // PII redactor's 40+ char token pattern (a raw "AAA…AAA" blob does).
      // The 500-char cap is applied before redaction, so the resulting line
      // still has exactly 500 chars for any prompt whose word tokens pass
      // through the redactor unchanged.
      const longPrompt = ('word ').repeat(1000);
      await service.logAiCall({
        action: 'text_generation',
        model: 'gpt-4o-mini',
        durationMs: 500,
        prompt: longPrompt,
        success: true,
      });

      const content = (fs.appendFile as unknown as jest.Mock).mock.calls[0][1];
      const parsed = JSON.parse(content.trim());
      expect(parsed.prompt).toHaveLength(500);
    });
  });
});
