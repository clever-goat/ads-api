import {
  Column,
  DataType,
  Default,
  ForeignKey,
  BelongsTo,
  Model,
  PrimaryKey,
  Table,
  Unique,
} from 'sequelize-typescript';
import { BrandIdentity } from './brand-identity.model';

@Table({ tableName: 'brand_identity_scores', underscored: true, timestamps: false })
export class BrandIdentityScore extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @Unique
  @ForeignKey(() => BrandIdentity)
  @Column(DataType.UUID)
  declare brandIdentityId: string;

  @BelongsTo(() => BrandIdentity)
  declare brandIdentity: BrandIdentity;

  @Default(0)
  @Column(DataType.SMALLINT)
  declare overallScore: number;

  @Default({})
  @Column(DataType.JSONB)
  declare breakdown: Record<string, number>;

  @Default([])
  @Column(DataType.JSONB)
  declare tips: string[];

  @Default(DataType.NOW)
  @Column(DataType.DATE)
  declare calculatedAt: Date;
}
