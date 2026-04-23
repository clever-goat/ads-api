import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/sequelize';
import { Group } from '../groups/group.model';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationCategory } from '../notifications/notification.model';
import { SocialConnectionsService } from './social-connections.service';
import {
  SocialConnection,
  SocialConnectionStatus,
} from './social-connection.model';
import { EncryptionService } from './encryption.service';
import { PlatformAdapterRegistry } from './platform-adapters/platform-adapter.registry';

/** Refresh tokens this many ms before their recorded expiry. */
const SAFETY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Daily cron that keeps OAuth tokens alive for publishing. Runs in whichever
 * process loads ScheduleModule. Delegates all platform-specific work to
 * PlatformAdapter implementations — the cron itself never mentions Facebook
 * or LinkedIn.
 *
 * Flow for each due connection:
 * 1. Resolve adapter by platform name; skip if none registered (defensive).
 * 2. Ask adapter for a refreshed token.
 * 3. Success → SocialConnectionsService.updateTokens (encrypts + resets status).
 * 4. Null/failure → mark expired + dispatch CONNECTION_EXPIRED notification.
 *
 * If the adapter returns null we treat it as "user must reconnect" — that's
 * the safe default for platforms without auto-refresh (LinkedIn stub) or
 * for refresh attempts that hit a revoked consent.
 */
@Injectable()
export class TokenRefreshService {
  private readonly logger = new Logger(TokenRefreshService.name);

  constructor(
    @InjectModel(Group) private readonly groupModel: typeof Group,
    private readonly connections: SocialConnectionsService,
    private readonly encryption: EncryptionService,
    private readonly registry: PlatformAdapterRegistry,
    private readonly notifications: NotificationsService,
  ) {}

  /** 04:15 UTC every day — off-peak, staggered from other daily crons. */
  @Cron('15 4 * * *', { name: 'token-refresh', timeZone: 'UTC' })
  async handleRefresh(): Promise<void> {
    // SocialConnectionsModule is imported by both AppModule and (transitively)
    // WorkerModule, so without a guard this cron would fire in both the API
    // and worker processes. Concurrent token rotation is unsafe — the second
    // refresh attempt uses an already-rotated FB token and marks the
    // connection expired. Run in the worker process only.
    if (process.env.APP_ROLE !== 'worker') return;

    const platforms = this.registry.platforms();
    const due = await this.connections.findDueForRefresh(
      SAFETY_WINDOW_MS,
      platforms,
    );

    if (due.length === 0) {
      this.logger.debug('No connections due for token refresh');
      return;
    }

    this.logger.log(
      `Found ${due.length} connection(s) due for token refresh within ${SAFETY_WINDOW_MS / 86400000}d`,
    );

    let refreshed = 0;
    let expired = 0;

    for (const connection of due) {
      const adapter = this.registry.get(connection.platform);
      if (!adapter) {
        this.logger.warn(
          `No adapter for platform "${connection.platform}" (connection ${connection.id}) — skipping`,
        );
        continue;
      }

      const accessToken = connection.accessToken
        ? this.encryption.decrypt(connection.accessToken)
        : null;
      const refreshToken = connection.refreshToken
        ? this.encryption.decrypt(connection.refreshToken)
        : null;

      if (!accessToken) {
        await this.expire(connection, 'no_stored_access_token');
        expired++;
        continue;
      }

      try {
        const next = await adapter.refreshToken(connection, {
          accessToken,
          refreshToken,
        });

        if (!next) {
          await this.expire(connection, 'adapter_returned_null');
          expired++;
          continue;
        }

        await this.connections.updateTokens(connection.id, {
          accessToken: next.accessToken,
          refreshToken: next.refreshToken ?? null,
          expiresAt: next.expiresAt ?? null,
        });
        refreshed++;
      } catch (err) {
        this.logger.warn(
          `Token refresh threw for ${connection.id}: ${(err as Error).message}`,
        );
        await this.expire(connection, 'adapter_threw');
        expired++;
      }
    }

    this.logger.log(
      `Token refresh complete — refreshed=${refreshed} expired=${expired}`,
    );
  }

  /**
   * Shared expiry path used by both the refresh cron and the base publisher
   * when a publish hits an auth error. Marks the row expired and fires a
   * user-facing notification (deduped by the model — idempotent if the row
   * is already expired, the mark is a no-op).
   */
  async expire(connection: SocialConnection, reason: string): Promise<void> {
    if (connection.status === SocialConnectionStatus.EXPIRED) return;

    await this.connections.markExpired(connection.id);

    const group = await this.groupModel.findByPk(connection.groupId, {
      attributes: ['id', 'organizationId'],
    });
    if (!group) {
      this.logger.warn(
        `Cannot send CONNECTION_EXPIRED notification for ${connection.id}: group not found`,
      );
      return;
    }

    try {
      await this.notifications.send({
        orgId: group.organizationId,
        groupId: connection.groupId,
        category: NotificationCategory.CONNECTION_EXPIRED,
        titleKey: 'connection_expired.title',
        bodyKey: 'connection_expired.body',
        bodyVars: { platform: this.platformLabel(connection.platform) },
        metadata: {
          connectionId: connection.id,
          platform: connection.platform,
          externalAccountName: connection.externalAccountName,
          reason,
        },
      });
    } catch (err) {
      this.logger.warn(
        `CONNECTION_EXPIRED notification failed for ${connection.id}: ${(err as Error).message}`,
      );
    }
  }

  private platformLabel(platform: string): string {
    switch (platform) {
      case 'facebook':
        return 'Facebook';
      case 'linkedin':
        return 'LinkedIn';
      case 'instagram':
        return 'Instagram';
      case 'x':
        return 'X';
      default:
        return platform;
    }
  }
}
