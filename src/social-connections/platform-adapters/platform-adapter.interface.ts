import type { SocialConnection } from '../social-connection.model';

/**
 * Decrypted token bundle passed to adapters. Adapters never touch the DB or
 * encryption directly — they only see plaintext tokens and return plaintext
 * tokens. Storage + crypto is handled by SocialConnectionsService.
 */
export interface AdapterTokens {
  accessToken: string;
  refreshToken: string | null;
}

/**
 * Result of a token refresh. `refreshToken` is optional because some
 * platforms (Facebook's fb_exchange_token) do not use refresh tokens at all —
 * they rotate the access token directly.
 */
export interface RefreshedToken {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: Date | null;
}

/**
 * How we classify an error returned from a platform API call. This drives
 * whether BullMQ retries (transient) and whether we flip the connection to
 * `expired` + notify the user (auth).
 */
export type ErrorKind = 'auth' | 'transient' | 'permanent' | 'unknown';

export interface ClassifiedError {
  kind: ErrorKind;
  message: string;
  /** Raw platform-specific code (e.g. Facebook error code, HTTP status). */
  code?: string | number;
}

/**
 * Each platform (Facebook, LinkedIn, …) implements this interface. All
 * platform-specific logic lives in adapters so the cron + base publisher stay
 * platform-agnostic.
 *
 * Adapters are registered in PlatformAdapterRegistry and resolved by the
 * `platform` column on social_connections.
 */
export interface PlatformAdapter {
  readonly platform: string;

  /**
   * Refresh the stored credentials using whatever mechanism the platform
   * supports. Called by TokenRefreshService ahead of expiry.
   *
   * Returns `null` if the platform does not support refresh (e.g. the user
   * must reconnect) OR if the refresh attempt failed in a way that suggests
   * the user's consent was revoked. Returning null signals the caller to
   * flip the connection to `expired`.
   */
  refreshToken(
    connection: SocialConnection,
    tokens: AdapterTokens,
  ): Promise<RefreshedToken | null>;

  /**
   * Classify an error from a publish attempt. The publisher throws raw
   * errors; the base class uses this to decide whether to mark the
   * connection expired and whether to notify the user.
   */
  classifyError(error: unknown): ClassifiedError;
}

/** DI token for injecting the set of registered adapters. */
export const PLATFORM_ADAPTERS = Symbol('PLATFORM_ADAPTERS');
