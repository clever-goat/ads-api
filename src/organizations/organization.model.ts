import {
  Column,
  CreatedAt,
  DataType,
  Default,
  HasMany,
  Model,
  PrimaryKey,
  Table,
  Unique,
  UpdatedAt,
} from 'sequelize-typescript';
import { OrganizationMember } from './organization-member.model';
import { Group } from '../groups/group.model';

@Table({ tableName: 'organizations', underscored: true })
export class Organization extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @Column(DataType.STRING)
  declare name: string;

  @Unique
  @Column(DataType.STRING)
  declare slug: string;

  @Column(DataType.TEXT)
  declare logoUrl: string | null;

  @Unique
  @Column(DataType.UUID)
  declare ownerUserId: string | null;

  @Column(DataType.STRING(255))
  declare stripeCustomerId: string | null;

  @HasMany(() => OrganizationMember)
  declare members: OrganizationMember[];

  @HasMany(() => Group)
  declare groups: Group[];

  @CreatedAt
  declare createdAt: Date;

  @UpdatedAt
  declare updatedAt: Date;
}
