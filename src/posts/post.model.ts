import {
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  BelongsTo,
  HasMany,
  Model,
  PrimaryKey,
  Table,
  UpdatedAt,
} from 'sequelize-typescript';
import { Group } from '../groups/group.model';
import { ContentPlan } from '../content-plans/content-plan.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { MediaAsset } from '../media-assets/media-asset.model';
import { PostRevision } from './post-revision.model';

export enum PostSource {
  CONTENT_PLAN = 'content_plan',
  AUTOPILOT = 'autopilot',
  MANUAL = 'manual',
}

export enum PostStatus {
  PLANNED = 'planned',
  DRAFT = 'draft',
  NEEDS_REVIEW = 'needs_review',
  APPROVED = 'approved',
  SCHEDULED = 'scheduled',
  PUBLISHED = 'published',
  FAILED = 'failed',
  CANCELED = 'canceled',
}

export enum Platform {
  FACEBOOK = 'facebook',
  INSTAGRAM = 'instagram',
  LINKEDIN = 'linkedin',
  X = 'x',
  TIKTOK = 'tiktok',
  THREADS = 'threads',
  PINTEREST = 'pinterest',
  YOUTUBE = 'youtube',
  OTHER = 'other',
}

@Table({ tableName: 'posts', underscored: true })
export class Post extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Group)
  @Column(DataType.UUID)
  declare groupId: string;

  @BelongsTo(() => Group)
  declare group: Group;

  @ForeignKey(() => ContentPlan)
  @Column({ type: DataType.UUID, allowNull: true })
  declare contentPlanId: string | null;

  @BelongsTo(() => ContentPlan)
  declare contentPlan: ContentPlan;

  @ForeignKey(() => BrandIdentity)
  @Column(DataType.UUID)
  declare brandIdentityId: string;

  @BelongsTo(() => BrandIdentity)
  declare brandIdentity: BrandIdentity;

  @Default(PostSource.CONTENT_PLAN)
  @Column(DataType.STRING(20))
  declare source: PostSource;

  @Default(PostStatus.DRAFT)
  @Column(DataType.STRING(20))
  declare status: PostStatus;

  @Column(DataType.TEXT)
  declare contentText: string | null;

  @Column(DataType.STRING(500))
  declare title: string | null;

  @Column(DataType.STRING(20))
  declare platform: Platform;

  @Column(DataType.STRING(10))
  declare language: string | null;

  @Column(DataType.STRING(255))
  declare topic: string | null;

  @Column(DataType.TEXT)
  declare angle: string | null;

  @Column(DataType.TEXT)
  declare reasoning: string | null;

  @Column(DataType.DATE)
  declare scheduledFor: Date | null;

  @Column(DataType.DATE)
  declare publishedAt: Date | null;

  @Column(DataType.DATE)
  declare generatedAt: Date | null;

  /** ID of the post on the target platform (Facebook Graph, LinkedIn UGC, etc.). */
  @Column(DataType.STRING(255))
  declare platformPostId: string | null;

  /** User-set opt-out: skip this post when selecting few-shot examples. */
  @Default(false)
  @Column(DataType.BOOLEAN)
  declare excludedFromLearning: boolean;

  @Column(DataType.UUID)
  declare createdBy: string | null;

  @ForeignKey(() => MediaAsset)
  @Column(DataType.UUID)
  declare mediaAssetId: string | null;

  @BelongsTo(() => MediaAsset)
  declare mediaAsset: MediaAsset | null;

  @Column(DataType.JSONB)
  declare chatHistory: Record<string, unknown>[] | null;

  @HasMany(() => PostRevision)
  declare revisions: PostRevision[];

  @CreatedAt
  declare createdAt: Date;

  @UpdatedAt
  declare updatedAt: Date;
}
