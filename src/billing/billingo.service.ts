import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  BillingoCreatePartnerRequest,
  BillingoPartner,
  BillingoCreateDocumentRequest,
  BillingoDocument,
  BillingoErrorBody,
} from './billingo.dto';

/**
 * Thin REST wrapper around the Billingo API v3.
 *
 * Auth: `X-API-KEY` header (per Billingo spec on SwaggerHub Billingo/Billingo).
 * Base URL: configurable via `BILLINGO_BASE_URL`, default `https://api.billingo.hu/v3`.
 *
 * Uses native Node 18+ `fetch` to stay consistent with the rest of the
 * codebase (no axios dependency). All methods throw `BillingoApiError` on
 * non-2xx responses so the caller (and the BullMQ retry layer) can react.
 */
@Injectable()
export class BillingoService {
  private readonly logger = new Logger(BillingoService.name);

  constructor(private readonly config: ConfigService) {}

  /** True if Billingo credentials are present. */
  isConfigured(): boolean {
    return !!this.config.get<string>('BILLINGO_API_KEY');
  }

  private get baseUrl(): string {
    return this.config.get<string>('BILLINGO_BASE_URL') ?? 'https://api.billingo.hu/v3';
  }

  private get apiKey(): string {
    const key = this.config.get<string>('BILLINGO_API_KEY');
    if (!key) {
      throw new BadRequestException(
        'Billingo is not configured. Set BILLINGO_API_KEY in your environment.',
      );
    }
    return key;
  }

  /** Block (számlatömb) ID — must be configured before any document can be issued. */
  getBlockId(): number {
    const raw = this.config.get<string>('BILLINGO_BLOCK_ID');
    if (!raw) {
      throw new BadRequestException(
        'BILLINGO_BLOCK_ID is not configured. Create a block in Billingo Dashboard and set the env var.',
      );
    }
    const num = Number(raw);
    if (!Number.isInteger(num) || num <= 0) {
      throw new BadRequestException(`BILLINGO_BLOCK_ID must be a positive integer (got: ${raw})`);
    }
    return num;
  }

  // ── Partners ────────────────────────────────────────────────

  async createPartner(req: BillingoCreatePartnerRequest): Promise<BillingoPartner> {
    return this.request<BillingoPartner>('POST', '/partners', req);
  }

  // ── Documents ───────────────────────────────────────────────

  async createDocument(req: BillingoCreateDocumentRequest): Promise<BillingoDocument> {
    return this.request<BillingoDocument>('POST', '/documents', req);
  }

  /**
   * Download an issued document as a PDF binary.
   *
   * Note: per the Billingo spec, this endpoint may return **202 Accepted**
   * if the PDF is still being generated. Caller should retry on 202 — we
   * surface that as a `BillingoNotReadyError` so the BullMQ worker treats
   * it as a transient failure and uses the standard backoff.
   */
  async downloadDocument(documentId: number): Promise<Buffer> {
    const url = `${this.baseUrl}/documents/${documentId}/download`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'X-API-KEY': this.apiKey },
    });

    if (res.status === 202) {
      throw new BillingoNotReadyError(`Document ${documentId} PDF not ready yet (202)`);
    }
    if (!res.ok) {
      const body = await this.safeReadBody(res);
      throw new BillingoApiError(res.status, body, `GET /documents/${documentId}/download`);
    }
    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  }

  /**
   * Send the issued document via email. If `emails` is omitted, Billingo
   * uses the partner's stored email addresses.
   */
  async sendDocumentEmail(documentId: number, emails?: string[]): Promise<void> {
    await this.request<unknown>('POST', `/documents/${documentId}/send`, { emails });
  }

  // ── Internals ───────────────────────────────────────────────

  private async request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const res = await fetch(url, {
      method,
      headers: {
        'X-API-KEY': this.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    // Rate limit observability — log when we're getting close to the limit
    const remaining = res.headers.get('X-RateLimit-Remaining');
    if (remaining !== null && Number(remaining) < 10) {
      this.logger.warn(`Billingo rate limit nearly exhausted: ${remaining} remaining`);
    }

    if (!res.ok) {
      const errBody = await this.safeReadBody(res);
      // 429 = rate limit hit. Honor Retry-After by surfacing a typed error.
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('Retry-After') ?? '60');
        throw new BillingoRateLimitError(retryAfter, errBody);
      }
      throw new BillingoApiError(res.status, errBody, `${method} ${path}`);
    }

    // Some endpoints return 204 No Content
    if (res.status === 204) return undefined as T;

    return (await res.json()) as T;
  }

  private async safeReadBody(res: Response): Promise<BillingoErrorBody | string> {
    try {
      const text = await res.text();
      try {
        return JSON.parse(text) as BillingoErrorBody;
      } catch {
        return text;
      }
    } catch {
      return '';
    }
  }
}

// ── Error classes ─────────────────────────────────────────────

/**
 * Generic Billingo API error. Carries the HTTP status and the parsed body
 * (if available) so the BullMQ worker can decide whether to retry.
 */
export class BillingoApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: BillingoErrorBody | string,
    public readonly endpoint: string,
  ) {
    const bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
    super(`Billingo API error ${status} on ${endpoint}: ${bodyStr}`);
    this.name = 'BillingoApiError';
  }

  /**
   * 4xx (other than 408/429) are typically permanent and should NOT be retried.
   * 5xx and 408/429 are transient and SHOULD be retried.
   */
  get isRetryable(): boolean {
    if (this.status >= 500) return true;
    if (this.status === 408 || this.status === 429) return true;
    return false;
  }
}

/**
 * 429 Too Many Requests. The worker should respect `retryAfterSeconds`.
 */
export class BillingoRateLimitError extends BillingoApiError {
  constructor(public readonly retryAfterSeconds: number, body: BillingoErrorBody | string) {
    super(429, body, 'rate-limit');
    this.name = 'BillingoRateLimitError';
  }
}

/**
 * 202 from `/download` — the PDF is still being generated.
 * Caller should retry after a short delay.
 */
export class BillingoNotReadyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BillingoNotReadyError';
  }
}
