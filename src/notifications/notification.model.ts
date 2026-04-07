import {
  Column,
  DataType,
  Default,
  ForeignKey,
  BelongsTo,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { Organization } from '../organizations/organization.model';
import { Group } from '../groups/group.model';

export enum NotificationCategory {
  POST_NEEDS_REVIEW = 'post_needs_review',
  POST_APPROVED = 'post_approved',
  POST_PUBLISHED = 'post_published',
  POST_FAILED = 'post_failed',
  CONNECTION_EXPIRED = 'connection_expired',
  LIMIT_REACHED = 'limit_reached',
  MEMBER_JOINED = 'member_joined',
  MEMBER_INVITED = 'member_invited',
  CALENDAR_READY = 'calendar_ready',
  SYSTEM = 'system',
}

@Table({ tableName: 'notifications', underscored: true, timestamps: false })
export class Notification extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Organization)
  @Column(DataType.UUID)
  declare orgId: string;

  @BelongsTo(() => Organization)
  declare organization: Organization;

  @Column(DataType.UUID)
  declare userId: string | null;

  @ForeignKey(() => Group)
  @Column(DataType.UUID)
  declare groupId: string | null;

  @BelongsTo(() => Group)
  declare group: Group | null;

  @Column(DataType.STRING(50))
  declare category: string;

  @Column(DataType.STRING(255))
  declare title: string;

  @Column(DataType.STRING(100))
  declare titleKey: string | null;

  @Default({})
  @Column(DataType.JSONB)
  declare titleVars: Record<string, string>;

  @Column(DataType.TEXT)
  declare body: string | null;

  @Column(DataType.STRING(100))
  declare bodyKey: string | null;

  @Default({})
  @Column(DataType.JSONB)
  declare bodyVars: Record<string, string>;

  @Default({})
  @Column(DataType.JSONB)
  declare metadata: Record<string, unknown>;

  @Default([])
  @Column(DataType.ARRAY(DataType.UUID))
  declare readBy: string[];

  @Default(DataType.NOW)
  @Column(DataType.DATE)
  declare createdAt: Date;
}
