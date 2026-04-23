import {
  Column,
  DataType,
  Default,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';

/**
 * Webhook idempotency record. Stripe occasionally re-delivers events;
 * presence of a row here means we already processed that event.
 */
@Table({ tableName: 'stripe_events', underscored: true, timestamps: false })
export class StripeEvent extends Model {
  @PrimaryKey
  @Column(DataType.STRING(255))
  declare id: string; // Stripe event.id (evt_xxx)

  @Column(DataType.STRING(100))
  declare type: string;

  @Default({})
  @Column(DataType.JSONB)
  declare payload: Record<string, unknown>;

  @Default(DataType.NOW)
  @Column(DataType.DATE)
  declare processedAt: Date;
}
