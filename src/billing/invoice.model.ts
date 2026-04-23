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

export enum InvoiceStatus {
  PENDING = 'pending',
  PAID = 'paid',
  FAILED = 'failed',
  VOIDED = 'voided',
}

/**
 * Mirror of provider-issued (Billingo) invoices, linked to Stripe payments.
 * Created in the `invoice.payment_succeeded` webhook handler. The actual
 * Billingo HTTP call is enqueued to a BullMQ retry queue (Phase B).
 *
 * Field naming is intentionally vendor-agnostic (`provider_*`) — see
 * migration 029 for the rename history from Számlázz.hu.
 */
@Table({ tableName: 'invoices', underscored: true })
export class Invoice extends Model {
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
  declare stripeInvoiceId: string;

  @Column(DataType.STRING(255))
  declare providerInvoiceId: string | null;

  @Column(DataType.STRING(50))
  declare providerInvoiceNumber: string | null;

  /**
   * Amount in the MAJOR currency unit (HUF forint, USD dollar, …).
   *
   * The Stripe webhook handler is the boundary where smallest-unit values from
   * `Stripe.Invoice.amount_paid` get normalised to major units via
   * `stripeAmountToMajorUnit()`. By the time anything reads this column, the
   * value is the actual price the customer paid (e.g. `8990` for the Pro plan).
   *
   * See `stripe-currency-units.ts` for the canonical conversion helper and the
   * special-handling-currency rationale.
   */
  @Column(DataType.INTEGER)
  declare amountTotal: number;

  @Default('huf')
  @Column(DataType.STRING(10))
  declare currency: string;

  @Default(InvoiceStatus.PENDING)
  @Column(DataType.STRING(20))
  declare status: InvoiceStatus;

  @Column(DataType.TEXT)
  declare invoicePdfUrl: string | null;

  @Column(DataType.DATE)
  declare issuedAt: Date | null;

  @CreatedAt
  declare createdAt: Date;

  @UpdatedAt
  declare updatedAt: Date;
}
