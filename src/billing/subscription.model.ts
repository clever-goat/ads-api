import {
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  BelongsTo,
  Model,
  PrimaryKey,
  Table,
  UpdatedAt,
} from 'sequelize-typescript';
import { Organization } from '../organizations/organization.model';
import type { Tier } from './billing.constants';

export enum SubscriptionStatus {
  TRIALING = 'trialing',
  ACTIVE = 'active',
  PAST_DUE = 'past_due',
  CANCELED = 'canceled',
  INCOMPLETE = 'incomplete',
  UNPAID = 'unpaid',
}

export type BillingInterval = 'month' | 'year';

@Table({ tableName: 'subscriptions', underscored: true })
export class Subscription extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Organization)
  @Column(DataType.UUID)
  declare organizationId: string;

  @BelongsTo(() => Organization)
  declare organization: Organization;

  // ── Stripe identifiers ──
  @Column(DataType.STRING(255))
  declare stripeCustomerId: string;

  @Column(DataType.STRING(255))
  declare stripeSubscriptionId: string | null;

  @Column(DataType.STRING(255))
  declare stripePriceId: string | null;

  // ── Business state ──
  @Default('free')
  @Column(DataType.STRING(20))
  declare tier: Tier;

  @Column(DataType.STRING(10))
  declare billingInterval: BillingInterval | null;

  @Default(SubscriptionStatus.ACTIVE)
  @Column(DataType.STRING(20))
  declare status: SubscriptionStatus;

  // ── Lifecycle ──
  @Column(DataType.DATE)
  declare currentPeriodStart: Date | null;

  @Column(DataType.DATE)
  declare currentPeriodEnd: Date | null;

  @Default(false)
  @Column(DataType.BOOLEAN)
  declare cancelAtPeriodEnd: boolean;

  @Column(DataType.DATE)
  declare canceledAt: Date | null;

  @Column(DataType.DATE)
  declare trialEnd: Date | null;

  // ── Pending downgrade (end-of-period) ──
  @Column(DataType.STRING(20))
  declare pendingTier: Tier | null;

  @Column(DataType.STRING(255))
  declare pendingPriceId: string | null;

  @Column(DataType.DATE)
  declare pendingChangeAt: Date | null;

  @CreatedAt
  declare createdAt: Date;

  @UpdatedAt
  declare updatedAt: Date;
}
