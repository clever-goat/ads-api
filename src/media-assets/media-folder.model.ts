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
import { MediaAsset } from './media-asset.model';

/**
 * A folder in the media library file manager.
 *
 * Flat structure (no nesting for MVP). Each folder belongs to a group.
 * Campaign folders are auto-created when a content plan is saved with
 * imageMode='ai' — they have a `contentPlanId` link so the system knows
 * where to store generated images.
 *
 * Unique constraint: (groupId, name) — no duplicate folder names per group.
 */
@Table({ tableName: 'media_folders', underscored: true })
export class MediaFolder extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Group)
  @Column(DataType.UUID)
  declare groupId: string;

  @BelongsTo(() => Group)
  declare group: Group;

  @Column(DataType.STRING(255))
  declare name: string;

  /** If set, this folder was auto-created for a content plan. */
  @ForeignKey(() => ContentPlan)
  @Column(DataType.UUID)
  declare contentPlanId: string | null;

  @BelongsTo(() => ContentPlan)
  declare contentPlan: ContentPlan | null;

  @HasMany(() => MediaAsset)
  declare assets: MediaAsset[];

  @CreatedAt
  declare createdAt: Date;

  @UpdatedAt
  declare updatedAt: Date;
}
