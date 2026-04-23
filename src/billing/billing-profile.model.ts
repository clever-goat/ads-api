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

/**
 * Required for NAV-compliant invoices via Billingo.
 * Stripe customer name/email is not enough for Hungarian e-számla.
 *
 * Lifecycle: created on first Stripe Checkout (the frontend opens a modal
 * before the upgrade flow if no profile exists — see C-flow in
 * `docs/manual/subscriptions.md`). Editable later in Settings → Billing.
 */
@Table({ tableName: 'billing_profiles', underscored: true })
export class BillingProfile extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @ForeignKey(() => Organization)
  @Column(DataType.UUID)
  declare organizationId: string;

  @BelongsTo(() => Organization)
  declare organization: Organization;

  @Column(DataType.STRING(255))
  declare legalName: string;

  @Column(DataType.STRING(50))
  declare taxNumber: string | null;

  @Column(DataType.STRING(50))
  declare euVatNumber: string | null;

  @Default(false)
  @Column(DataType.BOOLEAN)
  declare isCompany: boolean;

  @Default('HU')
  @Column(DataType.STRING(2))
  declare country: string;

  @Column(DataType.STRING(20))
  declare postalCode: string;

  @Column(DataType.STRING(100))
  declare city: string;

  @Column(DataType.STRING(255))
  declare addressLine: string;

  @Column(DataType.STRING(255))
  declare email: string;

  /**
   * Cached Billingo Partner ID. The buyer is a separate entity in Billingo
   * (`POST /v3/partners`); we create it on first invoice and reuse it here
   * for all subsequent invoices to avoid duplicate Partner records.
   */
  @Column(DataType.STRING(255))
  declare providerPartnerId: string | null;

  @CreatedAt
  declare createdAt: Date;

  @UpdatedAt
  declare updatedAt: Date;
}
