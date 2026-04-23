import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { EncryptionService } from '../../../src/social-connections/encryption.service';
import { randomBytes } from 'crypto';

/**
 * Build a ConfigService mock that honors the default-value parameter
 * (`config.get(key, default)`). Without this, the service falls into a
 * NaN version trap — the real ConfigService supports the fallback arg.
 */
function buildConfigMock(values: Record<string, string>) {
  return {
    get: jest.fn((key: string, defaultValue?: unknown) =>
      key in values ? values[key] : defaultValue,
    ),
  };
}

describe('EncryptionService', () => {
  const TEST_KEY = randomBytes(32).toString('hex'); // 64 hex chars

  let service: EncryptionService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        EncryptionService,
        {
          provide: ConfigService,
          useValue: buildConfigMock({
            SOCIAL_TOKEN_ENCRYPTION_KEY_V1: TEST_KEY,
            SOCIAL_TOKEN_ENCRYPTION_CURRENT_VERSION: '1',
          }),
        },
      ],
    }).compile();

    service = module.get(EncryptionService);
  });

  it('encrypt → decrypt roundtrip returns original plaintext', () => {
    const plaintext = 'EAAGm0PX4ZCpsBO9xK3ZBvX...long-facebook-token';
    const encrypted = service.encrypt(plaintext);
    expect(service.decrypt(encrypted)).toBe(plaintext);
  });

  it('writes the current version prefix on new ciphertext', () => {
    const encrypted = service.encrypt('x');
    expect(encrypted.startsWith('v1:')).toBe(true);
  });

  it('produces different ciphertext on each call (random IV)', () => {
    const plaintext = 'same-token';
    const a = service.encrypt(plaintext);
    const b = service.encrypt(plaintext);
    expect(a).not.toBe(b);
    // Both decrypt to the same thing
    expect(service.decrypt(a)).toBe(plaintext);
    expect(service.decrypt(b)).toBe(plaintext);
  });

  it('handles empty string', () => {
    const encrypted = service.encrypt('');
    expect(service.decrypt(encrypted)).toBe('');
  });

  it('handles unicode / special characters', () => {
    const plaintext = 'tökéletesen működő 🔐 token!';
    const encrypted = service.encrypt(plaintext);
    expect(service.decrypt(encrypted)).toBe(plaintext);
  });

  it('throws on tampered ciphertext (GCM auth tag verification)', () => {
    const encrypted = service.encrypt('valid-token');
    const [prefix, body] = encrypted.split(':');
    const buf = Buffer.from(body, 'base64');
    buf[buf.length - 1] ^= 0xff;
    const tampered = `${prefix}:${buf.toString('base64')}`;

    expect(() => service.decrypt(tampered)).toThrow();
  });

  it('throws on truncated payload', () => {
    expect(() => service.decrypt('v1:dG9vLXNob3J0')).toThrow('Encrypted payload too short');
  });

  it('throws on unknown key version', () => {
    // A well-formed `v9:` prefix the service has no key for.
    expect(() => service.decrypt('v9:aaaa')).toThrow(/unknown key version/);
  });

  describe('legacy fallback', () => {
    it('decrypts unversioned blobs when SOCIAL_TOKEN_ENCRYPTION_KEY is set', async () => {
      const legacyKey = randomBytes(32).toString('hex');

      // First, create a service that writes as v1 with `legacyKey` (acts like pre-rotation).
      const preRotation = await Test.createTestingModule({
        providers: [
          EncryptionService,
          {
            provide: ConfigService,
            useValue: buildConfigMock({
              SOCIAL_TOKEN_ENCRYPTION_KEY_V1: legacyKey,
              SOCIAL_TOKEN_ENCRYPTION_CURRENT_VERSION: '1',
            }),
          },
        ],
      }).compile();
      const prior = preRotation.get(EncryptionService);
      const blob = prior.encrypt('legacy-token');
      // Strip the version prefix to simulate an unversioned row written by
      // the pre-versioning implementation (same crypto format, no `v1:`).
      const unversioned = blob.replace(/^v1:/, '');

      // Now a service that has ONLY the legacy key set should read it back.
      const legacyModule = await Test.createTestingModule({
        providers: [
          EncryptionService,
          {
            provide: ConfigService,
            useValue: buildConfigMock({
              SOCIAL_TOKEN_ENCRYPTION_KEY: legacyKey,
              SOCIAL_TOKEN_ENCRYPTION_CURRENT_VERSION: '2', // V1 not set — forces zero-key warning path
              SOCIAL_TOKEN_ENCRYPTION_KEY_V2: randomBytes(32).toString('hex'),
            }),
          },
        ],
      }).compile();
      const legacyService = legacyModule.get(EncryptionService);
      expect(legacyService.decrypt(unversioned)).toBe('legacy-token');
    });

    it('refuses unversioned blobs when legacy key is absent', async () => {
      expect(() => service.decrypt('aaaa')).toThrow(
        /SOCIAL_TOKEN_ENCRYPTION_KEY \(legacy\) is not set/,
      );
    });
  });
});
