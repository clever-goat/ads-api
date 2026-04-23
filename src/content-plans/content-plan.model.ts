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
import { BrandIdentity } from '../brand-identities/brand-identity.model';

export enum ContentPlanStatus {
  GENERATING = 'generating',
  ACTIVE = 'active',
  PAUSED = 'paused',
  ARCHIVED = 'archived',
}

export enum PublishMode {
  MANUAL = 'manual', // Only for the internal default plan
  SEMI_AUTO = 'semi_auto',
  AUTOPILOT = 'autopilot',
}

export enum ContentPlanGoal {
  AWARENESS = 'awareness',
  EDUCATION = 'education',
  CONVERSION = 'conversion',
  ENGAGEMENT = 'engagement',
  LAUNCH = 'launch',
  GENERAL = 'general',
}

export enum SchedulingMode {
  MANUAL = 'manual', // User-defined cadence (postsPerDay/activeDays/activeHours)
  INTELLIGENT = 'intelligent', // AI-driven scheduling (Calendar Intelligence — Pro+)
}

export enum ImageMode {
  NONE = 'none', // No images on generated posts
  AI = 'ai', // DALL-E generates an image per post
  RANDOM_FROM_FOLDERS = 'random_from_folders', // Pick random image from specified folders
}

@Table({ tableName: 'content_plans', underscored: true })
export class ContentPlan extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Group)
  @Column(DataType.UUID)
  declare groupId: string;

  @BelongsTo(() => Group)
  declare group: Group;

  @ForeignKey(() => BrandIdentity)
  @Column(DataType.UUID)
  declare brandIdentityId: string;

  @BelongsTo(() => BrandIdentity)
  declare brandIdentity: BrandIdentity;

  @Column(DataType.STRING(255))
  declare name: string;

  @Default(ContentPlanStatus.ACTIVE)
  @Column(DataType.STRING(20))
  declare status: ContentPlanStatus;

  @Default([])
  @Column(DataType.JSONB)
  declare channelTargets: unknown[];

  @Default(PublishMode.MANUAL)
  @Column(DataType.STRING(20))
  declare publishMode: PublishMode;

  @Default(ContentPlanGoal.GENERAL)
  @Column(DataType.STRING(20))
  declare goal: ContentPlanGoal;

  @Default(SchedulingMode.MANUAL)
  @Column(DataType.STRING(20))
  declare schedulingMode: SchedulingMode;

  @Column(DataType.JSONB)
  declare cadence: Record<string, unknown> | null;

  @Column(DataType.JSONB)
  declare rules: Record<string, unknown> | null;

  @Column(DataType.JSONB)
  declare autopilotConfig: Record<string, unknown> | null;

  @Column(DataType.DATEONLY)
  declare startDate: string | null;

  @Column(DataType.DATEONLY)
  declare endDate: string | null;

  @Default(false)
  @Column(DataType.BOOLEAN)
  declare internal: boolean;

  @Default(ImageMode.NONE)
  @Column(DataType.STRING(20))
  declare imageMode: ImageMode;

  /** Folder IDs to pick from when imageMode = 'random_from_folders'. */
  @Column(DataType.JSONB)
  declare imageFolderIds: string[] | null;

  @Column(DataType.UUID)
  declare createdBy: string | null;

  @CreatedAt
  declare createdAt: Date;

  @UpdatedAt
  declare updatedAt: Date;
}
