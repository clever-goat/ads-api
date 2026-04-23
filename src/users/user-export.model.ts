import {
  Column,
  CreatedAt,
  DataType,
  Default,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';

export enum UserExportStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  READY = 'ready',
  FAILED = 'failed',
  EXPIRED = 'expired',
}

@Table({ tableName: 'user_exports', underscored: true, timestamps: false })
export class UserExport extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @Column({ type: DataType.UUID, allowNull: false })
  declare userId: string;

  @Default(UserExportStatus.PENDING)
  @Column(DataType.STRING(20))
  declare status: UserExportStatus;

  @Column(DataType.TEXT)
  declare storagePath: string | null;

  @Column(DataType.BIGINT)
  declare fileSize: number | null;

  @CreatedAt
  @Column({
    field: 'requested_at',
    type: DataType.DATE,
    allowNull: false,
    defaultValue: DataType.NOW,
  })
  declare requestedAt: Date;

  @Column(DataType.DATE)
  declare completedAt: Date | null;

  @Column(DataType.DATE)
  declare expiresAt: Date | null;

  @Column(DataType.TEXT)
  declare error: string | null;
}
