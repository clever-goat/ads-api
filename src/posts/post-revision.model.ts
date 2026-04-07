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
import { Post } from './post.model';

export enum ChangeType {
  GENERATED = 'generated',
  USER_EDIT = 'user_edit',
  REGENERATED = 'regenerated',
  AUTO_FIX = 'auto_fix',
  APPROVAL_EVENT = 'approval_event',
}

@Table({ tableName: 'post_revisions', underscored: true, timestamps: false })
export class PostRevision extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Post)
  @Column(DataType.UUID)
  declare postId: string;

  @BelongsTo(() => Post)
  declare post: Post;

  @Column(DataType.STRING(20))
  declare changeType: ChangeType;

  @Column(DataType.JSONB)
  declare diff: Record<string, unknown> | null;

  @Column(DataType.JSONB)
  declare snapshot: Record<string, unknown> | null;

  @Column(DataType.UUID)
  declare editorUserId: string | null;

  @Default(DataType.NOW)
  @Column(DataType.DATE)
  declare createdAt: Date;
}
