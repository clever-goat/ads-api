import {
  BelongsTo,
  Column,
  DataType,
  Default,
  ForeignKey,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { Organization } from './organization.model';

export enum OrgRole {
  ORG_ADMIN = 'org_admin',
  EDITOR = 'editor',
  VIEWER = 'viewer',
}

@Table({
  tableName: 'organization_members',
  underscored: true,
  createdAt: false,
  updatedAt: false,
})
export class OrganizationMember extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Organization)
  @Column(DataType.UUID)
  declare organizationId: string;

  @BelongsTo(() => Organization)
  declare organization: Organization;

  @Column(DataType.STRING)
  declare userId: string;

  @Column(DataType.STRING)
  declare email: string;

  @Default(OrgRole.EDITOR)
  @Column(DataType.ENUM(...Object.values(OrgRole)))
  declare role: OrgRole;

  @Default(DataType.NOW)
  @Column(DataType.DATE)
  declare invitedAt: Date;

  @Column(DataType.DATE)
  declare joinedAt: Date | null;
}
