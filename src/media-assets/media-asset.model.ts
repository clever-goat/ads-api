import {
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { Group } from '../groups/group.model';
import { MediaFolder } from './media-folder.model';

export enum MediaSource {
  AI_GENERATED = 'ai_generated',
  UPLOADED = 'uploaded',
}

@Table({ tableName: 'media_assets', underscored: true, updatedAt: false })
export class MediaAsset extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Group)
  @Column(DataType.UUID)
  declare groupId: string;

  @Column(DataType.TEXT)
  declare url: string;

  @Column(DataType.STRING(500))
  declare filename: string | null;

  @Default('image/png')
  @Column(DataType.STRING(100))
  declare mimeType: string;

  @Column(DataType.INTEGER)
  declare sizeBytes: number | null;

  @Default(MediaSource.UPLOADED)
  @Column(DataType.STRING(20))
  declare source: MediaSource;

  @Default({})
  @Column(DataType.JSONB)
  declare metadata: Record<string, unknown>;

  @Column(DataType.UUID)
  declare createdBy: string;

  /** NULL = root level (not inside any folder). */
  @ForeignKey(() => MediaFolder)
  @Column(DataType.UUID)
  declare folderId: string | null;

  @BelongsTo(() => MediaFolder)
  declare folder: MediaFolder | null;

  @CreatedAt
  declare createdAt: Date;
}
