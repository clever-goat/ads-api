import {
  redactPii,
  redactPiiDeep,
} from '../../../src/app-logger/pii-redactor';

describe('redactPii', () => {
  it('returns an empty string unchanged (no-op fast path)', () => {
    expect(redactPii('')).toBe('');
  });

  describe('emails', () => {
    it('masks the local part of an email, keeps first char + full domain', () => {
      expect(redactPii('user peter.szollar@clevergoat.io')).toBe(
        'user p***@clevergoat.io',
      );
    });

    it('handles multiple emails in the same string', () => {
      const out = redactPii('cc: alice@example.com and bob@example.com');
      expect(out).toBe('cc: a***@example.com and b***@example.com');
    });
  });

  describe('Bearer tokens', () => {
    it('strips the token body after "Bearer"', () => {
      const redacted = redactPii(
        'Authorization: Bearer abcdefghijklmnopqrstuvwxyz1234567890',
      );
      expect(redacted).toBe('Authorization: Bearer ***');
    });

    it('also catches "Token" and "Authorization" variants (case-insensitive)', () => {
      expect(redactPii('token AAABBBCCCDDDEEEFFFGGGHHHIIIJJJ1234')).toMatch(
        /token \*\*\*/i,
      );
      expect(redactPii('authorization zzzzzzzzzzzzzzzzzzzzzzzzzz')).toMatch(
        /authorization \*\*\*/i,
      );
    });
  });

  describe('phone numbers', () => {
    it('masks a +36 phone while keeping the last 4 digits', () => {
      const redacted = redactPii('Call me at +36 30 123 4567 tomorrow');
      expect(redacted).toMatch(/\+36\*\*\*4567/);
    });

    it('leaves short digit runs (under 9 digits) alone', () => {
      // 8 digits — could be a PO box / order number, not a phone.
      expect(redactPii('order 12345678')).toBe('order 12345678');
    });
  });

  describe('long tokens', () => {
    it('masks 40+ char alphanumeric blobs', () => {
      const token = 'EAAGm0PX4ZCpsBO9xK3ZBvXabcdefghijklmnopqrstuvwxyz1234';
      const out = redactPii(`stored ${token}`);
      expect(out).toBe(`stored ${token.slice(0, 4)}***${token.slice(-4)}`);
    });

    it('leaves UUIDs alone so they can still be used for correlation', () => {
      const uuid = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
      // UUID literal is 36 chars — below the 40 char threshold AND matches the UUID shape.
      expect(redactPii(`id=${uuid}`)).toBe(`id=${uuid}`);
    });

    it('does not touch strings under 40 chars', () => {
      // 39 a's — below the token threshold
      const short = 'a'.repeat(39);
      expect(redactPii(short)).toBe(short);
    });
  });

  describe('idempotence', () => {
    it('is a no-op when run on already-redacted text', () => {
      const original = 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9abcdefghij';
      const once = redactPii(original);
      expect(redactPii(once)).toBe(once);
    });
  });
});

describe('redactPiiDeep', () => {
  it('recursively redacts strings inside nested structures', () => {
    const input = {
      user: { email: 'alice@x.io' },
      history: ['signed in as bob@x.io', { note: 'ok' }],
      count: 3,
      flag: true,
    };
    const out = redactPiiDeep(input) as typeof input;
    expect(out.user.email).toBe('a***@x.io');
    expect(out.history[0]).toBe('signed in as b***@x.io');
    expect((out.history[1] as any).note).toBe('ok');
    expect(out.count).toBe(3);
    expect(out.flag).toBe(true);
  });

  it('returns non-string scalars unchanged', () => {
    expect(redactPiiDeep(42)).toBe(42);
    expect(redactPiiDeep(null)).toBeNull();
    expect(redactPiiDeep(false)).toBe(false);
    expect(redactPiiDeep(undefined)).toBeUndefined();
  });

  it('handles arrays at the top level', () => {
    const out = redactPiiDeep(['hi', 'x@y.com']);
    expect(out).toEqual(['hi', 'x***@y.com']);
  });

  it('does not redact object keys (those are field names, not values)', () => {
    const out = redactPiiDeep({ 'user@x.com': 'x@y.com' }) as Record<string, string>;
    // Key is untouched; value is redacted.
    expect(Object.keys(out)[0]).toBe('user@x.com');
    expect(out['user@x.com']).toBe('x***@y.com');
  });
});
