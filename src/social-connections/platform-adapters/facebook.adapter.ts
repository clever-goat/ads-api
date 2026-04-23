import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { SocialConnection } from '../social-connection.model';
import type {
  AdapterTokens,
  ClassifiedError,
  PlatformAdapter,
  RefreshedToken,
} from './platform-adapter.interface';

interface FacebookTokenResponse {
  access_token: string;
  token_type: string;
  expires_in?: number;
}

/**
 * Facebook's token model is unusual: there is no refresh_token grant. Instead
 * you re-exchange the current long-lived User Access Token for a new one via
 * `grant_type=fb_exchange_token`, which resets the 60-day clock. This only
 * works while the current token is still valid — if we wait until after
 * expiry, the user must reconnect.
 *
 * Page Access Tokens (what we actually store for publishing) derived from a
 * long-lived User Token do not expire on their own. In practice this means
 * we rarely need to refresh — but we still try, because the exchange is
 * cheap and guards against edge cases where the underlying user token has
 * been rotated.
 */
@Injectable()
export class FacebookAdapter implements PlatformAdapter {
  readonly platform = 'facebook';
  private readonly logger = new Logger(FacebookAdapter.name);
  private readonly graphApiBase = 'https://graph.facebook.com/v22.0';
  private readonly appId: string;
  private readonly appSecret: string;

  constructor(config: ConfigService) {
    this.appId = config.get<string>('FACEBOOK_APP_ID', '');
    this.appSecret = config.get<string>('FACEBOOK_APP_SECRET', '');
  }

  async refreshToken(
    connection: SocialConnection,
    tokens: AdapterTokens,
  ): Promise<RefreshedToken | null> {
    if (!this.appId || !this.appSecret) {
      this.logger.warn(
        `Cannot refresh FB connection ${connection.id}: app credentials not configured`,
      );
      return null;
    }

    const params = new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: this.appId,
      client_secret: this.appSecret,
      fb_exchange_token: tokens.accessToken,
    });

    let response: Response;
    try {
      response = await fetch(
        `${this.graphApiBase}/oauth/access_token?${params.toString()}`,
      );
    } catch (err) {
      this.logger.warn(
        `FB refresh network error for ${connection.id}: ${(err as Error).message}`,
      );
      return null;
    }

    const body = (await response.json()) as
      | FacebookTokenResponse
      | { error?: { message?: string; code?: number } };

    if (!response.ok) {
      const fbError = (body as { error?: { message?: string; code?: number } })
        .error;
      this.logger.warn(
        `FB refresh failed for ${connection.id}: ${fbError?.message ?? 'unknown'} (code ${fbError?.code ?? '?'})`,
      );
      return null;
    }

    const ok = body as FacebookTokenResponse;
    const expiresIn = ok.expires_in ?? 5184000;
    return {
      accessToken: ok.access_token,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    };
  }

  classifyError(error: unknown): ClassifiedError {
    if (!(error instanceof Error)) {
      return { kind: 'unknown', message: String(error) };
    }

    const msg = error.message;

    const codeMatch = /code\s+(\d+)|\((\d+)\)/i.exec(msg);
    const code = codeMatch ? Number(codeMatch[1] ?? codeMatch[2]) : undefined;

    const authCodes = new Set([190, 102, 10, 459, 463, 467]);
    if (code && authCodes.has(code)) {
      return { kind: 'auth', message: msg, code };
    }

    if (/oauth|access token|expired|invalid token|session has expired/i.test(msg)) {
      return { kind: 'auth', message: msg, code };
    }

    if ((error as Error & { nonRetryable?: boolean }).nonRetryable) {
      return { kind: 'permanent', message: msg, code };
    }

    if (/network|timeout|econn|fetch failed/i.test(msg)) {
      return { kind: 'transient', message: msg, code };
    }

    return { kind: 'unknown', message: msg, code };
  }
}
