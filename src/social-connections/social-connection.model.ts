import {
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  BelongsTo,
  Model,
  PrimaryKey,
  Table,
  UpdatedAt,
} from 'sequelize-typescript';
import { Group } from '../groups/group.model';

export enum SocialConnectionStatus {
  CONNECTED = 'connected',
  EXPIRED = 'expired',
  DISCONNECTED = 'disconnected',
  ERROR = 'error',
}

/**
 * OAuth-linked platform account for publishing.
 *
 * One SocialConnection = one platform account (page, profile, …) connected
 * to one group. Tokens are stored AES-256-GCM encrypted at the application
 * layer — the DB only sees ciphertext. Decryption happens exclusively in
 * `EncryptionService`.
 *
 * Unique constraint: (groupId, platform, externalAccountId) — prevents
 * duplicate connections of the same account.
 */
@Table({ tableName: 'social_connections', underscored: true })
export class SocialConnection extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Group)
  @Column(DataType.UUID)
  declare groupId: string;

  @BelongsTo(() => Group)
  declare group: Group;

  @Column(DataType.STRING(20))
  declare platform: string;

  @Default(SocialConnectionStatus.DISCONNECTED)
  @Column(DataType.STRING(20))
  declare status: SocialConnectionStatus;

  /** Platform-specific account/page identifier (e.g. Facebook Page ID). */
  @Column(DataType.STRING(255))
  declare externalAccountId: string;

  /** Human-readable display name (e.g. "CleverGoat"). */
  @Column(DataType.STRING(255))
  declare externalAccountName: string | null;

  /** AES-256-GCM encrypted OAuth access token. */
  @Column(DataType.TEXT)
  declare accessToken: string | null;

  /** AES-256-GCM encrypted OAuth refresh token. */
  @Column(DataType.TEXT)
  declare refreshToken: string | null;

  @Column(DataType.DATE)
  declare tokenExpiresAt: Date | null;

  /** Granted OAuth scopes/permissions. */
  @Column(DataType.JSONB)
  declare scopes: string[] | null;

  @Column(DataType.DATE)
  declare lastHealthCheck: Date | null;

  @CreatedAt
  declare createdAt: Date;

  @UpdatedAt
  declare updatedAt: Date;
}
