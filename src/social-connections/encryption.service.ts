import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

/** Marker prefix for versioned ciphertexts. Keep the colon — it's the delimiter. */
const VERSION_PREFIX_RE = /^v(\d+):(.+)$/;

/** Env var naming convention: `SOCIAL_TOKEN_ENCRYPTION_KEY_V<n>`. */
function envKeyName(version: number): string {
  return `SOCIAL_TOKEN_ENCRYPTION_KEY_V${version}`;
}

/**
 * Application-level encryption for OAuth tokens stored in Postgres.
 *
 * Uses AES-256-GCM (authenticated encryption). The ciphertext format is:
 *   `v<n>:base64(iv + authTag + ciphertext)`
 *
 * The `v<n>` prefix names which key the row was encrypted with. This lets
 * us rotate keys without breaking existing data: new writes always use the
 * current version, reads pick up the version from the blob and look up
 * the right key.
 *
 * ## Configuration
 *
 * - `SOCIAL_TOKEN_ENCRYPTION_CURRENT_VERSION` — integer, the version new
 *   writes use (defaults to 1).
 * - `SOCIAL_TOKEN_ENCRYPTION_KEY_V1`, `..._V2`, … — per-version 64-hex-char
 *   keys. At least the current version must be set.
 * - `SOCIAL_TOKEN_ENCRYPTION_KEY` (legacy, no version) — read-only fallback
 *   for rows written before versioned prefixes existed. Never used for new
 *   writes. Can be removed once the migration script has re-encrypted all
 *   legacy rows.
 *
 * ## Rotation
 *
 * See `scripts/rotate-social-token-key.ts` — the operator generates a new
 * V<n+1> key, bumps `SOCIAL_TOKEN_ENCRYPTION_CURRENT_VERSION`, runs the
 * script which re-encrypts every social_connections row under the new
 * version. The old V<n> key stays in env for the duration of any rollback
 * window, then can be removed.
 */
@Injectable()
export class EncryptionService {
  private readonly logger = new Logger(EncryptionService.name);
  private readonly keys: Map<number, Buffer> = new Map();
  /** Legacy unversioned key — used only to decrypt pre-rotation blobs. */
  private readonly legacyKey: Buffer | null;
  private readonly currentVersion: number;

  constructor(private readonly config: ConfigService) {
    const isProd = this.config.get<string>('NODE_ENV') === 'production';
    this.currentVersion = Number(
      this.config.get<string>('SOCIAL_TOKEN_ENCRYPTION_CURRENT_VERSION', '1'),
    );

    // Load every versioned key we can find (V1..V10). The operator only
    // needs to define the current version + any rollback versions still
    // referenced by pre-rotation rows.
    for (let v = 1; v <= 10; v++) {
      const hex = this.config.get<string>(envKeyName(v));
      if (hex && hex.length === 64) {
        this.keys.set(v, Buffer.from(hex, 'hex'));
      }
    }

    // Legacy key: used when a blob has no `v<n>:` prefix (stored before the
    // versioning scheme existed). Never used for encrypt().
    const legacyHex = this.config.get<string>('SOCIAL_TOKEN_ENCRYPTION_KEY');
    if (legacyHex && legacyHex.length === 64) {
      this.legacyKey = Buffer.from(legacyHex, 'hex');
    } else {
      this.legacyKey = null;
    }

    // Validation: in prod the current version MUST be loaded.
    if (!this.keys.has(this.currentVersion)) {
      if (isProd) {
        throw new Error(
          `Current encryption key (${envKeyName(this.currentVersion)}) is not set to 64 hex chars in production`,
        );
      }
      this.logger.warn(
        `${envKeyName(this.currentVersion)} is missing or invalid — using zero key for dev/test only`,
      );
      this.keys.set(this.currentVersion, Buffer.alloc(32, 0));
    }

    this.logger.log(
      `EncryptionService ready — current=v${this.currentVersion}, loaded versions=[${[...this.keys.keys()].join(', ')}], legacy=${this.legacyKey ? 'yes' : 'no'}`,
    );
  }

  /**
   * Encrypt a plaintext string under the current key version.
   * Returns `v<n>:base64(iv‖authTag‖ciphertext)`.
   */
  encrypt(plaintext: string): string {
    const key = this.keys.get(this.currentVersion);
    if (!key) {
      throw new Error(
        `Encryption key for v${this.currentVersion} not loaded — cannot encrypt`,
      );
    }

    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, key, iv);

    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);

    const authTag = cipher.getAuthTag();
    const packed = Buffer.concat([iv, authTag, encrypted]);

    return `v${this.currentVersion}:${packed.toString('base64')}`;
  }

  /**
   * Decrypt a blob produced by `encrypt()` (any version), or a legacy
   * unversioned blob if SOCIAL_TOKEN_ENCRYPTION_KEY is set.
   *
   * Throws on tampered data, unknown key version, or wrong key (GCM auth
   * tag verification).
   */
  decrypt(encoded: string): string {
    const { version, body } = this.parseEncoded(encoded);
    const key = this.resolveKey(version);

    const packed = Buffer.from(body, 'base64');
    if (packed.length < IV_LENGTH + AUTH_TAG_LENGTH) {
      throw new Error('Encrypted payload too short');
    }

    const iv = packed.subarray(0, IV_LENGTH);
    const authTag = packed.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
    const ciphertext = packed.subarray(IV_LENGTH + AUTH_TAG_LENGTH);

    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return decrypted.toString('utf8');
  }

  /** Expose the current key version — used by the rotation script to skip already-current rows. */
  getCurrentVersion(): number {
    return this.currentVersion;
  }

  /** Return true if a blob is encrypted under the current version. */
  isCurrentVersion(encoded: string): boolean {
    const { version } = this.parseEncoded(encoded);
    return version === this.currentVersion;
  }

  // ── Internal ─────────────────────────────────────────────

  private parseEncoded(encoded: string): { version: number | null; body: string } {
    const match = VERSION_PREFIX_RE.exec(encoded);
    if (!match) return { version: null, body: encoded };
    return { version: Number(match[1]), body: match[2] };
  }

  private resolveKey(version: number | null): Buffer {
    if (version === null) {
      if (!this.legacyKey) {
        throw new Error(
          'Encountered unversioned ciphertext but SOCIAL_TOKEN_ENCRYPTION_KEY (legacy) is not set',
        );
      }
      return this.legacyKey;
    }
    const key = this.keys.get(version);
    if (!key) {
      throw new Error(
        `Encrypted with unknown key version v${version} — set ${envKeyName(version)} or run the rotation script`,
      );
    }
    return key;
  }
}
