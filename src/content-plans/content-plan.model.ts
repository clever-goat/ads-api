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
  MANUAL = 'manual',        // Only for the internal default plan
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

  @Column(DataType.UUID)
  declare createdBy: string | null;

  @CreatedAt
  declare createdAt: Date;

  @UpdatedAt
  declare updatedAt: Date;
}
