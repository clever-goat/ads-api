import { Injectable, Logger } from '@nestjs/common';
import type { SocialConnection } from '../social-connection.model';
import type {
  AdapterTokens,
  ClassifiedError,
  PlatformAdapter,
  RefreshedToken,
} from './platform-adapter.interface';

/**
 * LinkedIn adapter — stub. LinkedIn OAuth + publishing are not yet wired to
 * real APIs (the publisher is a mock). When we flip LinkedIn to production,
 * this adapter should:
 *
 * - refreshToken: call POST /oauth/v2/accessToken with grant_type=refresh_token
 *   (LinkedIn refresh tokens live 365 days; access tokens 60 days).
 * - classifyError: map LinkedIn API error codes to our ErrorKind. 401 + REVOKED
 *   → 'auth'; 429 + 5xx → 'transient'; 400 validation → 'permanent'.
 *
 * For now both methods return safe defaults so the cron + base publisher can
 * run without crashing on LinkedIn connections.
 */
@Injectable()
export class LinkedInAdapter implements PlatformAdapter {
  readonly platform = 'linkedin';
  private readonly logger = new Logger(LinkedInAdapter.name);

  // eslint-disable-next-line @typescript-eslint/require-await
  async refreshToken(
    connection: SocialConnection,
    _tokens: AdapterTokens,
  ): Promise<RefreshedToken | null> {
    this.logger.debug(
      `LinkedIn refresh not implemented (connection ${connection.id}) — skipping`,
    );
    return null;
  }

  classifyError(error: unknown): ClassifiedError {
    const msg = error instanceof Error ? error.message : String(error);
    return { kind: 'unknown', message: msg };
  }
}
