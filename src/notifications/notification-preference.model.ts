import {
  Column,
  DataType,
  Default,
  ForeignKey,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { Organization } from '../organizations/organization.model';

@Table({ tableName: 'notification_preferences', underscored: true })
export class NotificationPreference extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @Column(DataType.UUID)
  declare userId: string;

  @ForeignKey(() => Organization)
  @Column(DataType.UUID)
  declare orgId: string;

  @Column(DataType.STRING(50))
  declare category: string;

  @Default(true)
  @Column(DataType.BOOLEAN)
  declare webEnabled: boolean;

  @Default(false)
  @Column(DataType.BOOLEAN)
  declare emailEnabled: boolean;

  @Default('en')
  @Column(DataType.STRING(5))
  declare locale: string;
}
