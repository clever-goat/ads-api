import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { redactPiiDeep } from './pii-redactor';

export interface LogEntry {
  module: string;
  action: string;
  level?: 'debug' | 'info' | 'warn' | 'error';
  groupId?: string | null;
  userId?: string | null;
  data?: Record<string, unknown>;
  durationMs?: number;
}

@Injectable()
export class AppLoggerService {
  private readonly logger = new Logger('AppLogger');
  private readonly logsDir: string;

  constructor() {
    this.logsDir = path.join(process.cwd(), 'logs');
    if (!fs.existsSync(this.logsDir)) {
      fs.mkdirSync(this.logsDir, { recursive: true });
    }
  }

  /**
   * Log an entry to a module-specific file. Non-blocking.
   *
   * Free-text strings inside `data` are run through `redactPiiDeep` before
   * being written. Structured IDs (`groupId`, `userId`) are kept raw — they
   * are opaque UUIDs, not PII on their own, and we need them for correlation.
   */
  async log(entry: LogEntry): Promise<void> {
    try {
      const scrubbedData = entry.data ? redactPiiDeep(entry.data) : {};

      const line = JSON.stringify({
        timestamp: new Date().toISOString(),
        module: entry.module,
        action: entry.action,
        level: entry.level ?? 'info',
        groupId: entry.groupId ?? null,
        userId: entry.userId ?? null,
        durationMs: entry.durationMs ?? null,
        ...(scrubbedData as Record<string, unknown>),
      }) + '\n';

      const filePath = path.join(this.logsDir, `${entry.module}.jsonl`);
      fs.appendFile(filePath, line, () => {});
    } catch (err) {
      this.logger.error(`Failed to write log: ${(err as Error).message}`);
    }
  }

  /**
   * Convenience: log an AI call with token/cost details.
   */
  async logAiCall(opts: {
    action: string;
    model: string;
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    cost?: number;
    durationMs: number;
    groupId?: string;
    userId?: string;
    prompt?: string;
    success: boolean;
    error?: string;
  }): Promise<void> {
    await this.log({
      module: 'ai',
      action: opts.action,
      level: opts.success ? 'info' : 'error',
      groupId: opts.groupId,
      userId: opts.userId,
      durationMs: opts.durationMs,
      data: {
        model: opts.model,
        promptTokens: opts.promptTokens,
        completionTokens: opts.completionTokens,
        totalTokens: opts.totalTokens,
        cost: opts.cost,
        prompt: opts.prompt?.slice(0, 500),
        success: opts.success,
        ...(opts.error && { error: opts.error }),
      },
    });
  }
}
