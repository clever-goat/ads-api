import {
  Column,
  DataType,
  Default,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';

@Table({ tableName: 'feedback', underscored: true, timestamps: false })
export class Feedback extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @Column(DataType.UUID)
  declare userId: string;

  @Column(DataType.STRING(30))
  declare category: string;

  @Column(DataType.TEXT)
  declare message: string;

  @Column(DataType.TEXT)
  declare pageUrl: string | null;

  @Default(DataType.NOW)
  @Column(DataType.DATE)
  declare createdAt: Date;
}
