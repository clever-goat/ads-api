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
import { Group } from './group.model';

export enum GroupRole {
  ADMIN = 'admin',
  EDITOR = 'editor',
  VIEWER = 'viewer',
}

@Table({ tableName: 'group_members', underscored: true, updatedAt: false })
export class GroupMember extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Group)
  @Column(DataType.UUID)
  declare groupId: string;

  @BelongsTo(() => Group)
  declare group: Group;

  @Column(DataType.STRING)
  declare userId: string;

  @Default(GroupRole.EDITOR)
  @Column(DataType.STRING)
  declare role: GroupRole;

  @CreatedAt
  declare createdAt: Date;
}
