import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import {
  SocialConnection,
  SocialConnectionStatus,
} from './social-connection.model';
import { EncryptionService } from './encryption.service';
import { BillingService } from '../billing/billing.service';
import type { CreateSocialConnectionDto } from './dto/create-social-connection.dto';
import type { SocialConnectionResponseDto } from './dto/social-connection-response.dto';

@Injectable()
export class SocialConnectionsService {
  private readonly logger = new Logger(SocialConnectionsService.name);

  constructor(
    @InjectModel(SocialConnection)
    private readonly model: typeof SocialConnection,
    private readonly encryption: EncryptionService,
    private readonly billing: BillingService,
  ) {}

  // ── Queries ─────────────────────────────────────────────

  async findAll(groupId: string): Promise<SocialConnectionResponseDto[]> {
    const rows = await this.model.findAll({
      where: { groupId },
      order: [['createdAt', 'DESC']],
    });
    return rows.map((r) => this.toResponse(r));
  }

  async findOne(
    id: string,
    groupId: string,
  ): Promise<SocialConnectionResponseDto> {
    const row = await this.findOrFail(id, groupId);
    return this.toResponse(row);
  }

  /**
   * Load a connection WITH decrypted tokens — for internal use by publishers only.
   * Never expose this via the API.
   */
  async findWithTokens(id: string): Promise<{
    connection: SocialConnection;
    accessToken: string | null;
    refreshToken: string | null;
  }> {
    const connection = await this.model.findByPk(id);
    if (!connection)
      throw new NotFoundException(`SocialConnection ${id} not found`);

    return {
      connection,
      accessToken: connection.accessToken
        ? this.encryption.decrypt(connection.accessToken)
        : null,
      refreshToken: connection.refreshToken
        ? this.encryption.decrypt(connection.refreshToken)
        : null,
    };
  }

  // ── Commands ────────────────────────────────────────────

  /**
   * Create a new connection (called by the OAuth callback handler).
   * Encrypts tokens before storage. Enforces tier-based connection limits.
   *
   * If a connection to the same (platform, externalAccountId) already exists
   * for this group, it is updated instead of creating a duplicate.
   */
  async create(
    groupId: string,
    dto: CreateSocialConnectionDto,
  ): Promise<SocialConnectionResponseDto> {
    // Check tier limit before creating
    await this.assertCanConnect(groupId);

    const existing = await this.model.findOne({
      where: {
        groupId,
        platform: dto.platform,
        externalAccountId: dto.externalAccountId,
      },
    });

    if (existing) {
      // Re-connect: update tokens + status
      await existing.update({
        status: SocialConnectionStatus.CONNECTED,
        externalAccountName:
          dto.externalAccountName ?? existing.externalAccountName,
        accessToken: this.encryption.encrypt(dto.accessToken),
        refreshToken: dto.refreshToken
          ? this.encryption.encrypt(dto.refreshToken)
          : existing.refreshToken,
        tokenExpiresAt: dto.tokenExpiresAt
          ? new Date(dto.tokenExpiresAt)
          : existing.tokenExpiresAt,
        scopes: dto.scopes ?? existing.scopes,
        lastHealthCheck: new Date(),
      });
      this.logger.log(
        `Re-connected existing social connection ${existing.id} (${dto.platform})`,
      );
      return this.toResponse(existing);
    }

    const row = await this.model.create({
      groupId,
      platform: dto.platform,
      status: SocialConnectionStatus.CONNECTED,
      externalAccountId: dto.externalAccountId,
      externalAccountName: dto.externalAccountName ?? null,
      accessToken: this.encryption.encrypt(dto.accessToken),
      refreshToken: dto.refreshToken
        ? this.encryption.encrypt(dto.refreshToken)
        : null,
      tokenExpiresAt: dto.tokenExpiresAt ? new Date(dto.tokenExpiresAt) : null,
      scopes: dto.scopes ?? null,
      lastHealthCheck: new Date(),
    });

    this.logger.log(
      `Created social connection ${row.id} (${dto.platform}) for group ${groupId}`,
    );
    return this.toResponse(row);
  }

  /**
   * Disconnect: wipe tokens, set status to disconnected.
   * The row stays in the DB (historical reference for posts that used it).
   */
  async disconnect(
    id: string,
    groupId: string,
  ): Promise<SocialConnectionResponseDto> {
    const row = await this.findOrFail(id, groupId);

    await row.update({
      status: SocialConnectionStatus.DISCONNECTED,
      accessToken: null,
      refreshToken: null,
      tokenExpiresAt: null,
    });

    this.logger.log(`Disconnected social connection ${id}`);
    return this.toResponse(row);
  }

  /**
   * Update stored tokens (called after a token refresh).
   */
  async updateTokens(
    id: string,
    tokens: {
      accessToken: string;
      refreshToken?: string | null;
      expiresAt?: Date | null;
    },
  ): Promise<void> {
    const row = await this.model.findByPk(id);
    if (!row) throw new NotFoundException(`SocialConnection ${id} not found`);

    await row.update({
      accessToken: this.encryption.encrypt(tokens.accessToken),
      refreshToken: tokens.refreshToken
        ? this.encryption.encrypt(tokens.refreshToken)
        : row.refreshToken,
      tokenExpiresAt: tokens.expiresAt ?? row.tokenExpiresAt,
      status: SocialConnectionStatus.CONNECTED,
      lastHealthCheck: new Date(),
    });
  }

  /**
   * Mark a connection as expired (token refresh failed or publish returned
   * an auth error). The row keeps its externalAccountId/name so the user can
   * reconnect without re-picking the page.
   */
  async markExpired(id: string): Promise<SocialConnection | null> {
    const row = await this.model.findByPk(id);
    if (!row) return null;
    if (row.status === SocialConnectionStatus.EXPIRED) return row;
    await row.update({
      status: SocialConnectionStatus.EXPIRED,
      lastHealthCheck: new Date(),
    });
    this.logger.warn(
      `Flipped social connection ${id} (${row.platform}) to expired`,
    );
    return row;
  }

  /**
   * Find connections that are due for a proactive token refresh:
   * - status is connected (ignore disconnected / expired / error)
   * - tokenExpiresAt is set and falls inside the safety window
   * - platform has a registered adapter (caller scopes this via platforms arg)
   *
   * The safety window is large on purpose — refreshing weeks before expiry
   * is cheap and protects against missed cron runs during incidents.
   */
  async findDueForRefresh(
    safetyWindowMs: number,
    platforms: string[],
  ): Promise<SocialConnection[]> {
    if (platforms.length === 0) return [];
    const threshold = new Date(Date.now() + safetyWindowMs);
    return this.model.findAll({
      where: {
        status: SocialConnectionStatus.CONNECTED,
        platform: { [Op.in]: platforms },
        tokenExpiresAt: { [Op.ne]: null, [Op.lte]: threshold },
      },
    });
  }

  /**
   * Health check: verify token expiry and update status accordingly.
   * Does NOT call the external platform API (that comes in Phase 2 with real OAuth).
   */
  async healthCheck(
    id: string,
    groupId: string,
  ): Promise<SocialConnectionResponseDto> {
    const row = await this.findOrFail(id, groupId);

    const now = new Date();
    let newStatus = row.status;

    if (row.status === SocialConnectionStatus.CONNECTED && row.tokenExpiresAt) {
      if (row.tokenExpiresAt <= now) {
        newStatus = SocialConnectionStatus.EXPIRED;
        this.logger.warn(`Social connection ${id} token expired`);
      }
    }

    await row.update({
      lastHealthCheck: now,
      status: newStatus,
    });

    return this.toResponse(row);
  }

  /**
   * Find a connected social connection for a given group + platform.
   * Used by publish workers to resolve which account to post to.
   * Returns null if no connected account exists for that platform.
   */
  async findConnectedByGroupAndPlatform(
    groupId: string,
    platform: string,
  ): Promise<SocialConnection | null> {
    return this.model.findOne({
      where: {
        groupId,
        platform,
        status: SocialConnectionStatus.CONNECTED,
      },
      order: [['createdAt', 'DESC']], // most recently connected wins
    });
  }

  /**
   * Count connected connections for a group.
   * Used by BillingService for tier limit enforcement.
   */
  async countConnected(groupId: string): Promise<number> {
    return this.model.count({
      where: { groupId, status: SocialConnectionStatus.CONNECTED },
    });
  }

  // ── Tier enforcement ────────────────────────────────────

  private async assertCanConnect(groupId: string): Promise<void> {
    const tier = await this.billing.getTier(groupId);
    const limits = this.billing.getLimits(tier);

    // -1 = unlimited
    if (limits.connections < 0) return;

    const count = await this.countConnected(groupId);
    if (count >= limits.connections) {
      throw new BadRequestException(
        `A jelenlegi csomagod (${tier}) maximum ${limits.connections} kapcsolatot engedélyez. ` +
          'Frissítsd az előfizetésed több kapcsolat hozzáadásához.',
      );
    }
  }

  // ── Helpers ─────────────────────────────────────────────

  private async findOrFail(
    id: string,
    groupId: string,
  ): Promise<SocialConnection> {
    const row = await this.model.findOne({ where: { id, groupId } });
    if (!row) throw new NotFoundException(`Social connection not found`);
    return row;
  }

  /** Strip sensitive fields from the model for API responses. */
  private toResponse(row: SocialConnection): SocialConnectionResponseDto {
    return {
      id: row.id,
      platform: row.platform,
      status: row.status,
      externalAccountId: row.externalAccountId,
      externalAccountName: row.externalAccountName,
      tokenExpiresAt: row.tokenExpiresAt?.toISOString() ?? null,
      scopes: row.scopes,
      lastHealthCheck: row.lastHealthCheck?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
