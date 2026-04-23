import {
  Column,
  CreatedAt,
  DataType,
  Default,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';

@Table({ tableName: 'user_deletions', underscored: true, timestamps: false })
export class UserDeletion extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @Column({ type: DataType.UUID, unique: true, allowNull: false })
  declare userId: string;

  @Column(DataType.STRING(255))
  declare email: string | null;

  @CreatedAt
  @Column({ field: 'requested_at', type: DataType.DATE, allowNull: false, defaultValue: DataType.NOW })
  declare requestedAt: Date;

  @Column(DataType.DATE)
  declare anonymizedAt: Date | null;

  @Column(DataType.TEXT)
  declare reason: string | null;
}
