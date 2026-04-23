import {
  Column,
  CreatedAt,
  DataType,
  Default,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';

/**
 * Admin-level audit record. Append-only. Every row represents one
 * "privileged action" on an org / user / member — see docs/manual/security.md.
 */
@Table({ tableName: 'admin_audit_log', underscored: true, timestamps: false })
export class AdminAuditLog extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @Column(DataType.UUID)
  declare actorUserId: string | null;

  @Column(DataType.STRING(255))
  declare actorEmail: string | null;

  /** `<resource>.<verb>` convention, e.g. `member.role_changed`, `organization.deleted`. */
  @Column(DataType.STRING(100))
  declare action: string;

  @Column(DataType.STRING(50))
  declare targetType: string | null;

  @Column(DataType.UUID)
  declare targetId: string | null;

  @Column(DataType.UUID)
  declare organizationId: string | null;

  @Column(DataType.UUID)
  declare groupId: string | null;

  @Column(DataType.JSONB)
  declare beforeState: Record<string, unknown> | null;

  @Column(DataType.JSONB)
  declare afterState: Record<string, unknown> | null;

  @Default({})
  @Column(DataType.JSONB)
  declare metadata: Record<string, unknown>;

  @CreatedAt
  declare createdAt: Date;
}
