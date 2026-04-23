import {
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  BelongsTo,
  HasOne,
  Model,
  PrimaryKey,
  Table,
  UpdatedAt,
} from 'sequelize-typescript';
import { Group } from '../groups/group.model';
import { BrandIdentityScore } from './brand-identity-score.model';

export enum BrandIdentityStatus {
  ACTIVE = 'active',
  DRAFT = 'draft',
  ARCHIVED = 'archived',
}

@Table({ tableName: 'brand_identities', underscored: true })
export class BrandIdentity extends Model {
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

  @Default(BrandIdentityStatus.DRAFT)
  @Column(DataType.STRING(20))
  declare status: BrandIdentityStatus;

  @Default(1)
  @Column(DataType.INTEGER)
  declare version: number;

  @Default(false)
  @Column(DataType.BOOLEAN)
  declare isDefault: boolean;

  @Column(DataType.TEXT)
  declare oneLiner: string | null;

  @Default({})
  @Column(DataType.JSONB)
  declare config: Record<string, unknown>;

  /** Project-level kill switch for the AI Learning Loop. */
  @Default(true)
  @Column(DataType.BOOLEAN)
  declare learningEnabled: boolean;

  @HasOne(() => BrandIdentityScore)
  declare score: BrandIdentityScore | null;

  @CreatedAt
  declare createdAt: Date;

  @UpdatedAt
  declare updatedAt: Date;
}
