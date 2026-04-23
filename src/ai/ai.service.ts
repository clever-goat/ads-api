import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { AppLoggerService } from '../app-logger/app-logger.service';

// Token pricing per 1M tokens (USD)
const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  'gpt-4o-mini': { input: 0.15, output: 0.60 },
  'gpt-4o': { input: 2.50, output: 10.00 },
  'gpt-4.1': { input: 2.00, output: 8.00 },
  'dall-e-3': { input: 0, output: 0 },
};

const DALLE_COST_PER_IMAGE: Record<string, number> = {
  '1024x1024': 0.04,
  '1792x1024': 0.08,
  '1024x1792': 0.08,
};

interface AiCallContext {
  groupId?: string;
  userId?: string;
}

interface AiCallLogData {
  action: string;
  model: string;
  prompt?: string;
  context?: AiCallContext;
}

/**
 * GDPR note: all chat completions are sent with `store: false` so OpenAI
 * does not retain them for distillation/evals. Abuse-monitoring retention
 * (up to 30 days in OpenAI's own systems) still applies — this is stated
 * verbatim in the public privacy policy.
 */
@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private client: OpenAI | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly appLogger: AppLoggerService,
  ) {
    const apiKey = this.config.get<string>('OPENAI_API_KEY');
    if (apiKey) {
      this.client = new OpenAI({
        apiKey,
        organization: this.config.get<string>('OPENAI_ORG_ID') || undefined,
        project: this.config.get<string>('OPENAI_PROJECT_ID') || undefined,
      });
      this.logger.log('AI service initialized with OpenAI');
    } else {
      this.logger.warn('OPENAI_API_KEY not set — AI features disabled');
    }
  }

  private getModel(): string {
    return this.config.get<string>('AI_DEFAULT_MODEL') ?? 'gpt-4o-mini';
  }

  private calculateCost(model: string, promptTokens: number, completionTokens: number): number {
    const pricing = MODEL_PRICING[model] ?? MODEL_PRICING['gpt-4o-mini'];
    return (promptTokens * pricing.input + completionTokens * pricing.output) / 1_000_000;
  }

  /** Wraps an AI call with timing + logging (success and failure). */
  private async withLogging<T>(
    log: AiCallLogData,
    fn: () => Promise<{ result: T; usage?: OpenAI.CompletionUsage; cost?: number }>,
  ): Promise<T | null> {
    const start = Date.now();
    try {
      const { result, usage, cost } = await fn();
      await this.appLogger.logAiCall({
        action: log.action,
        model: log.model,
        promptTokens: usage?.prompt_tokens,
        completionTokens: usage?.completion_tokens,
        totalTokens: usage?.total_tokens,
        cost: cost ?? (usage ? this.calculateCost(log.model, usage.prompt_tokens, usage.completion_tokens) : undefined),
        durationMs: Date.now() - start,
        groupId: log.context?.groupId,
        userId: log.context?.userId,
        prompt: log.prompt,
        success: true,
      });
      return result;
    } catch (error) {
      this.logger.error(`AI ${log.action} failed`, (error as Error).message);
      await this.appLogger.logAiCall({
        action: log.action,
        model: log.model,
        durationMs: Date.now() - start,
        groupId: log.context?.groupId,
        userId: log.context?.userId,
        prompt: log.prompt,
        success: false,
        error: (error as Error).message,
      });
      return null;
    }
  }

  async generateText(
    systemPrompt: string,
    userPrompt: string,
    context?: AiCallContext,
  ): Promise<string | null> {
    if (!this.client) return null;
    const model = this.getModel();

    return this.withLogging({ action: 'text_generation', model, prompt: userPrompt, context }, async () => {
      const response = await this.client!.chat.completions.create({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.7,
        max_tokens: 1500,
        store: false,
      });
      return {
        result: response.choices[0]?.message?.content?.trim() ?? null,
        usage: response.usage ?? undefined,
      };
    });
  }

  async generateWithMessages(
    systemPrompt: string,
    messages: { role: string; content: string }[],
    context?: AiCallContext,
  ): Promise<string | null> {
    if (!this.client) return null;
    const model = this.getModel();

    return this.withLogging({ action: 'chat_iteration', model, prompt: messages[messages.length - 1]?.content, context }, async () => {
      const response = await this.client!.chat.completions.create({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          ...messages.map((m) => ({
            role: m.role as 'user' | 'assistant',
            content: m.content,
          })),
        ],
        temperature: 0.7,
        max_tokens: 1500,
        store: false,
      });
      return {
        result: response.choices[0]?.message?.content?.trim() ?? null,
        usage: response.usage ?? undefined,
      };
    });
  }

  async generateImage(
    prompt: string,
    context?: AiCallContext,
  ): Promise<{ url: string } | null> {
    if (!this.client) return null;
    const size = '1024x1024';

    return this.withLogging({ action: 'image_generation', model: 'dall-e-3', prompt, context }, async () => {
      const response = await this.client!.images.generate({
        model: 'dall-e-3',
        prompt,
        n: 1,
        size,
        quality: 'standard',
      });
      const url = response.data?.[0]?.url;
      return {
        result: url ? { url } : null,
        cost: DALLE_COST_PER_IMAGE[size] ?? 0.04,
      };
    });
  }

  /**
   * Generate structured JSON from AI. Uses json_object response format
   * and lower temperature for deterministic planning tasks.
   */
  async generateStructuredJson<T = Record<string, unknown>>(
    systemPrompt: string,
    userPrompt: string,
    context?: AiCallContext,
  ): Promise<T | null> {
    if (!this.client) return null;
    const model = this.config.get<string>('AI_PLANNING_MODEL') ?? 'gpt-4o-mini';

    return this.withLogging({ action: 'calendar_planning', model, prompt: userPrompt.slice(0, 200), context }, async () => {
      const response = await this.client!.chat.completions.create({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.5,
        max_tokens: 4000,
        response_format: { type: 'json_object' },
        store: false,
      });
      const content = response.choices[0]?.message?.content?.trim() ?? null;
      return {
        result: content ? (JSON.parse(content) as T) : null,
        usage: response.usage ?? undefined,
      };
    });
  }

  async extractBrandFromWebsite(
    html: string,
    url: string,
    context?: AiCallContext,
  ): Promise<Record<string, unknown> | null> {
    if (!this.client) {
      this.logger.warn('AI service not available — skipping website extraction');
      return null;
    }

    const text = html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 8000);

    const model = this.getModel();
    const systemContent = `Te egy brand elemző AI vagy. A felhasználó megadja egy cég weboldalának szövegét.
A feladatod: kinyerni a brand információkat és visszaadni JSON formátumban.

Válaszolj KIZÁRÓLAG érvényes JSON-nel, semmilyen más szöveggel. A struktúra:
{
  "brandContext": {
    "description": "2-3 mondatos cégleírás amit találtál",
    "products": ["termék vagy szolgáltatás 1", "termék 2"],
    "uvp": "Miben különleges ez a cég (ha kiderül)",
    "painPoints": "Milyen problémát old meg (ha kiderül)"
  },
  "audience": {
    "persona": "Kinek szól az oldal (ha kiderül)",
    "demographics": {},
    "interests": []
  },
  "detectedTone": {
    "humor": 0-100,
    "formality": 0-100,
    "enthusiasm": 0-100
  }
}

Ha valamit nem tudsz kinyerni, hagyd üresen vagy null. Ne találj ki adatot, csak azt írd amit az oldalon találsz.`;

    return this.withLogging({ action: 'website_extraction', model, prompt: `Extract brand from: ${url}`, context }, async () => {
      const response = await this.client!.chat.completions.create({
        model,
        messages: [
          { role: 'system', content: systemContent },
          { role: 'user', content: `Weboldal URL: ${url}\n\nWeboldal szövege:\n${text}` },
        ],
        temperature: 0.3,
        max_tokens: 1000,
        store: false,
      });
      const content = response.choices[0]?.message?.content?.trim();
      if (!content) return { result: null, usage: response.usage ?? undefined };
      const jsonStr = content.replace(/^```json?\n?/, '').replace(/\n?```$/, '');
      return {
        result: JSON.parse(jsonStr) as Record<string, unknown>,
        usage: response.usage ?? undefined,
      };
    });
  }
}
