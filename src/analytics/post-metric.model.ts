import {
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { Post } from '../posts/post.model';

/**
 * One row per insights poll — keeps time-series data so we can show growth.
 * The "current" metrics for a post are always the newest row.
 */
@Table({ tableName: 'post_metrics', underscored: true, timestamps: false })
export class PostMetric extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Post)
  @Column({ type: DataType.UUID, allowNull: false })
  declare postId: string;

  @Column({ type: DataType.STRING(20), allowNull: false })
  declare platform: string;

  @CreatedAt
  @Column({
    field: 'collected_at',
    type: DataType.DATE,
    allowNull: false,
    defaultValue: DataType.NOW,
  })
  declare collectedAt: Date;

  @Default(0)
  @Column(DataType.INTEGER)
  declare impressions: number;

  @Default(0)
  @Column(DataType.INTEGER)
  declare reach: number;

  @Default(0)
  @Column(DataType.INTEGER)
  declare reactions: number;

  @Default(0)
  @Column(DataType.INTEGER)
  declare comments: number;

  @Default(0)
  @Column(DataType.INTEGER)
  declare shares: number;

  @Default(0)
  @Column(DataType.INTEGER)
  declare clicks: number;

  @Default(0)
  @Column(DataType.INTEGER)
  declare videoViews: number;

  @Column(DataType.DECIMAL(6, 3))
  declare engagementRate: number | null;

  @Default({})
  @Column(DataType.JSONB)
  declare raw: Record<string, unknown>;

  @Column(DataType.TEXT)
  declare error: string | null;
}
