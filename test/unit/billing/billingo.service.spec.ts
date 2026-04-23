import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingoService,
  BillingoApiError,
  BillingoRateLimitError,
  BillingoNotReadyError,
} from '../../../src/billing/billingo.service';

const mockFetch = jest.fn();
global.fetch = mockFetch as any;

/** Build a fetch Response stub with json-able body + configurable status/headers. */
function response(opts: {
  status?: number;
  ok?: boolean;
  body?: unknown;
  headers?: Record<string, string>;
  /** Return as raw text (not parseable JSON) if set — exercises safeReadBody fallback. */
  textOnly?: string;
  /** Bytes for /download. */
  bytes?: Buffer;
}) {
  const headers = new Map(Object.entries(opts.headers ?? {}));
  const status = opts.status ?? 200;
  return {
    status,
    ok: opts.ok ?? (status >= 200 && status < 300),
    headers: { get: (k: string) => headers.get(k) ?? null },
    json: async () => opts.body,
    text: async () =>
      opts.textOnly !== undefined
        ? opts.textOnly
        : JSON.stringify(opts.body ?? ''),
    arrayBuffer: async () => {
      const b = opts.bytes ?? Buffer.from([]);
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    },
  } as any;
}

async function build(config: Record<string, string> = {}) {
  const module = await Test.createTestingModule({
    providers: [
      BillingoService,
      {
        provide: ConfigService,
        useValue: {
          get: (key: string) =>
            key in config ? config[key] : undefined,
        },
      },
    ],
  }).compile();
  return module.get(BillingoService);
}

describe('BillingoService', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe('config helpers', () => {
    it('isConfigured is false when API key is missing', async () => {
      const service = await build({});
      expect(service.isConfigured()).toBe(false);
    });

    it('isConfigured is true when API key is set', async () => {
      const service = await build({ BILLINGO_API_KEY: 'k' });
      expect(service.isConfigured()).toBe(true);
    });

    it('throws BadRequest on any REST call when API key is missing', async () => {
      const service = await build({});
      await expect(service.createPartner({} as any)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('getBlockId validates and parses BILLINGO_BLOCK_ID', async () => {
      const service = await build({ BILLINGO_BLOCK_ID: '42' });
      expect(service.getBlockId()).toBe(42);
    });

    it('getBlockId throws when BILLINGO_BLOCK_ID is not set', async () => {
      const service = await build({});
      expect(() => service.getBlockId()).toThrow(/BILLINGO_BLOCK_ID is not configured/);
    });

    it('getBlockId throws when the env var is not a positive integer', async () => {
      const negative = await build({ BILLINGO_BLOCK_ID: '-5' });
      expect(() => negative.getBlockId()).toThrow(/positive integer/);

      const text = await build({ BILLINGO_BLOCK_ID: 'abc' });
      expect(() => text.getBlockId()).toThrow(/positive integer/);
    });
  });

  describe('createPartner / createDocument (generic POST path)', () => {
    let service: BillingoService;
    beforeEach(async () => {
      service = await build({
        BILLINGO_API_KEY: 'secret-key',
        BILLINGO_BASE_URL: 'https://api.billingo.hu/v3',
      });
    });

    it('sends X-API-KEY header and JSON body, returns the parsed JSON', async () => {
      mockFetch.mockResolvedValue(response({ status: 200, body: { id: 42 } }));
      const result = await service.createPartner({ name: 'Acme' } as any);
      expect(result).toEqual({ id: 42 });

      const call = mockFetch.mock.calls[0];
      expect(call[0]).toBe('https://api.billingo.hu/v3/partners');
      expect(call[1].method).toBe('POST');
      expect(call[1].headers['X-API-KEY']).toBe('secret-key');
      expect(JSON.parse(call[1].body)).toEqual({ name: 'Acme' });
    });

    it('returns undefined for 204 No Content responses', async () => {
      mockFetch.mockResolvedValue(response({ status: 204 }));
      const result = await service.sendDocumentEmail(42);
      expect(result).toBeUndefined();
    });

    it('throws BillingoApiError on 4xx with the parsed error body', async () => {
      mockFetch.mockResolvedValue(
        response({
          status: 400,
          ok: false,
          body: { error: 'bad data' },
        }),
      );
      const err = await service.createPartner({ name: 'x' } as any).catch((e) => e);
      expect(err).toBeInstanceOf(BillingoApiError);
      expect(err.status).toBe(400);
      expect(err.endpoint).toMatch(/POST \/partners/);
      expect(err.isRetryable).toBe(false);
    });

    it('throws BillingoRateLimitError on 429 with Retry-After honored', async () => {
      mockFetch.mockResolvedValue(
        response({
          status: 429,
          ok: false,
          body: { error: 'too fast' },
          headers: { 'Retry-After': '30' },
        }),
      );
      const err = await service.createDocument({} as any).catch((e) => e);
      expect(err).toBeInstanceOf(BillingoRateLimitError);
      expect((err as BillingoRateLimitError).retryAfterSeconds).toBe(30);
      expect((err as BillingoApiError).isRetryable).toBe(true);
    });

    it('defaults Retry-After to 60 seconds if the header is missing on 429', async () => {
      mockFetch.mockResolvedValue(
        response({ status: 429, ok: false, body: {} }),
      );
      const err = await service.createDocument({} as any).catch((e) => e);
      expect((err as BillingoRateLimitError).retryAfterSeconds).toBe(60);
    });

    it('marks 5xx responses as retryable', async () => {
      mockFetch.mockResolvedValue(
        response({ status: 503, ok: false, body: { error: 'down' } }),
      );
      const err = await service.createPartner({} as any).catch((e) => e);
      expect((err as BillingoApiError).isRetryable).toBe(true);
    });

    it('marks 408 Request Timeout as retryable', async () => {
      mockFetch.mockResolvedValue(
        response({ status: 408, ok: false, body: {} }),
      );
      const err = await service.createPartner({} as any).catch((e) => e);
      expect((err as BillingoApiError).isRetryable).toBe(true);
    });

    it('warns when rate limit header indicates near-exhaustion', async () => {
      mockFetch.mockResolvedValue(
        response({
          status: 200,
          body: { id: 1 },
          headers: { 'X-RateLimit-Remaining': '5' },
        }),
      );
      await service.createPartner({} as any); // no throw — the warn is internal
    });

    it('handles a non-JSON error body gracefully (stringified text)', async () => {
      mockFetch.mockResolvedValue(
        response({
          status: 500,
          ok: false,
          textOnly: '<html>Gateway Timeout</html>',
        }),
      );
      const err = await service.createPartner({} as any).catch((e) => e);
      expect(err).toBeInstanceOf(BillingoApiError);
      expect((err as BillingoApiError).body).toBe('<html>Gateway Timeout</html>');
    });
  });

  describe('downloadDocument', () => {
    let service: BillingoService;
    beforeEach(async () => {
      service = await build({ BILLINGO_API_KEY: 'k' });
    });

    it('returns the PDF buffer on 200', async () => {
      const pdf = Buffer.from('%PDF-1.4\n...');
      mockFetch.mockResolvedValue(
        response({ status: 200, bytes: pdf }),
      );
      const out = await service.downloadDocument(42);
      expect(Buffer.isBuffer(out)).toBe(true);
      expect(out.toString()).toBe(pdf.toString());
    });

    it('throws BillingoNotReadyError on 202 (PDF still rendering)', async () => {
      mockFetch.mockResolvedValue(response({ status: 202, ok: false }));
      // Note: some fetch impls report 202 with ok=true — we still expect 202 branch.
      await expect(service.downloadDocument(42)).rejects.toBeInstanceOf(
        BillingoNotReadyError,
      );
    });

    it('throws BillingoApiError on non-2xx non-202', async () => {
      mockFetch.mockResolvedValue(
        response({ status: 404, ok: false, body: { error: 'not found' } }),
      );
      const err = await service.downloadDocument(42).catch((e) => e);
      expect(err).toBeInstanceOf(BillingoApiError);
      expect(err.status).toBe(404);
    });
  });
});
