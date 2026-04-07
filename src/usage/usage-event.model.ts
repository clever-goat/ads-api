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
import { Group } from '../groups/group.model';
import { Post } from '../posts/post.model';

export enum UsageEventType {
  GENERATION = 'generation',
  CHAT_ITERATION = 'chat_iteration',
  PUBLISH = 'publish',
  IMAGE_GENERATION = 'image_generation',
}

@Table({ tableName: 'usage_events', underscored: true, updatedAt: false })
export class UsageEvent extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Group)
  @Column(DataType.UUID)
  declare groupId: string;

  @Column(DataType.UUID)
  declare userId: string;

  @Column(DataType.STRING(30))
  declare eventType: UsageEventType;

  @ForeignKey(() => Post)
  @Column(DataType.UUID)
  declare postId: string | null;

  @Default({})
  @Column(DataType.JSONB)
  declare metadata: Record<string, unknown>;

  @CreatedAt
  declare createdAt: Date;
}
