import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { NotFoundException } from '@nestjs/common';
import {
  InvoiceIssuerService,
  MissingBillingProfileError,
} from '../../../src/billing/invoice-issuer.service';
import { Invoice, InvoiceStatus } from '../../../src/billing/invoice.model';
import { BillingProfile } from '../../../src/billing/billing-profile.model';
import { Subscription } from '../../../src/billing/subscription.model';
import {
  BillingoApiError,
  BillingoService,
} from '../../../src/billing/billingo.service';

describe('InvoiceIssuerService', () => {
  let service: InvoiceIssuerService;

  const mockInvoiceModel = { findByPk: jest.fn() };
  const mockProfileModel = { findOne: jest.fn() };
  const mockSubModel = { findOne: jest.fn() };
  const mockBillingo = {
    createPartner: jest.fn(),
    createDocument: jest.fn(),
    getBlockId: jest.fn().mockReturnValue(12345),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        InvoiceIssuerService,
        { provide: getModelToken(Invoice), useValue: mockInvoiceModel },
        { provide: getModelToken(BillingProfile), useValue: mockProfileModel },
        { provide: getModelToken(Subscription), useValue: mockSubModel },
        { provide: BillingoService, useValue: mockBillingo },
      ],
    }).compile();

    service = module.get(InvoiceIssuerService);
  });

  const fakeInvoice = (overrides: any = {}) => ({
    id: 'inv-1',
    organizationId: 'org-1',
    stripeInvoiceId: 'in_test_1',
    amountTotal: 8990,
    currency: 'huf',
    providerInvoiceId: null,
    issuedAt: null,
    update: jest.fn(),
    ...overrides,
  });

  const fakeProfile = (overrides: any = {}) => ({
    id: 'bp-1',
    organizationId: 'org-1',
    legalName: 'Test Kft.',
    country: 'HU',
    postalCode: '1011',
    city: 'Budapest',
    addressLine: 'Fő utca 1.',
    taxNumber: '12345678-2-42',
    email: 'billing@test.hu',
    isCompany: true,
    providerPartnerId: null,
    update: jest.fn(),
    ...overrides,
  });

  it('throws NotFoundException when invoice not found', async () => {
    mockInvoiceModel.findByPk.mockResolvedValue(null);

    await expect(service.issueForLocalInvoice('inv-x')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('skips if providerInvoiceId already set (idempotent)', async () => {
    mockInvoiceModel.findByPk.mockResolvedValue(
      fakeInvoice({ providerInvoiceId: 'billingo-123' }),
    );

    await service.issueForLocalInvoice('inv-1');

    expect(mockBillingo.createDocument).not.toHaveBeenCalled();
  });

  it('throws MissingBillingProfileError when no profile', async () => {
    mockInvoiceModel.findByPk.mockResolvedValue(fakeInvoice());
    mockProfileModel.findOne.mockResolvedValue(null);

    await expect(service.issueForLocalInvoice('inv-1')).rejects.toThrow(
      MissingBillingProfileError,
    );
  });

  it('creates a Billingo partner if none cached', async () => {
    const invoice = fakeInvoice();
    const profile = fakeProfile();
    mockInvoiceModel.findByPk.mockResolvedValue(invoice);
    mockProfileModel.findOne.mockResolvedValue(profile);
    mockSubModel.findOne.mockResolvedValue(null);
    mockBillingo.createPartner.mockResolvedValue({ id: 999 });
    mockBillingo.createDocument.mockResolvedValue({
      id: 5001,
      invoice_number: 'GP-2026/001',
    });

    await service.issueForLocalInvoice('inv-1');

    expect(mockBillingo.createPartner).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Test Kft.' }),
    );
    expect(profile.update).toHaveBeenCalledWith({ providerPartnerId: '999' });
  });

  it('reuses cached partner ID', async () => {
    const invoice = fakeInvoice();
    const profile = fakeProfile({ providerPartnerId: '777' });
    mockInvoiceModel.findByPk.mockResolvedValue(invoice);
    mockProfileModel.findOne.mockResolvedValue(profile);
    mockSubModel.findOne.mockResolvedValue(null);
    mockBillingo.createDocument.mockResolvedValue({
      id: 5002,
      invoice_number: 'GP-2026/002',
    });

    await service.issueForLocalInvoice('inv-1');

    expect(mockBillingo.createPartner).not.toHaveBeenCalled();
  });

  it('creates Billingo document with correct amount (major unit)', async () => {
    const invoice = fakeInvoice({ amountTotal: 8990, currency: 'huf' });
    mockInvoiceModel.findByPk.mockResolvedValue(invoice);
    mockProfileModel.findOne.mockResolvedValue(fakeProfile({ providerPartnerId: '777' }));
    mockSubModel.findOne.mockResolvedValue(null);
    mockBillingo.createDocument.mockResolvedValue({
      id: 5003,
      invoice_number: 'GP-2026/003',
    });

    await service.issueForLocalInvoice('inv-1');

    expect(mockBillingo.createDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        items: expect.arrayContaining([
          expect.objectContaining({
            unit_price: 8990, // major unit, not 899000
            unit_price_type: 'gross',
            vat: '27%',
          }),
        ]),
      }),
    );
  });

  it('persists Billingo invoice ID and number on local row', async () => {
    const invoice = fakeInvoice();
    mockInvoiceModel.findByPk.mockResolvedValue(invoice);
    mockProfileModel.findOne.mockResolvedValue(fakeProfile({ providerPartnerId: '777' }));
    mockSubModel.findOne.mockResolvedValue(null);
    mockBillingo.createDocument.mockResolvedValue({
      id: 5004,
      invoice_number: 'GP-2026/004',
      invoice_url: 'https://billingo.hu/pdf/5004',
    });

    await service.issueForLocalInvoice('inv-1');

    expect(invoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        providerInvoiceId: '5004',
        providerInvoiceNumber: 'GP-2026/004',
        invoicePdfUrl: 'https://billingo.hu/pdf/5004',
        status: InvoiceStatus.PAID,
      }),
    );
  });

  describe('tax type resolution on partner creation', () => {
    it('marks natural persons as private_person (no taxcode path)', async () => {
      const invoice = fakeInvoice();
      mockInvoiceModel.findByPk.mockResolvedValue(invoice);
      mockProfileModel.findOne.mockResolvedValue(
        fakeProfile({ isCompany: false, taxNumber: null }),
      );
      mockSubModel.findOne.mockResolvedValue(null);
      mockBillingo.createPartner.mockResolvedValue({ id: 101 });
      mockBillingo.createDocument.mockResolvedValue({ id: 7, invoice_number: 'GP-2026/007' });

      await service.issueForLocalInvoice('inv-1');

      expect(mockBillingo.createPartner).toHaveBeenCalledWith(
        expect.objectContaining({ tax_type: 'private_person' }),
      );
    });

    it('marks HU-country companies as domestic_company', async () => {
      const invoice = fakeInvoice();
      mockInvoiceModel.findByPk.mockResolvedValue(invoice);
      mockProfileModel.findOne.mockResolvedValue(
        fakeProfile({ isCompany: true, country: 'HU' }),
      );
      mockSubModel.findOne.mockResolvedValue(null);
      mockBillingo.createPartner.mockResolvedValue({ id: 102 });
      mockBillingo.createDocument.mockResolvedValue({ id: 8, invoice_number: 'GP-2026/008' });

      await service.issueForLocalInvoice('inv-1');
      expect(mockBillingo.createPartner).toHaveBeenCalledWith(
        expect.objectContaining({ tax_type: 'domestic_company' }),
      );
    });

    it('marks non-HU companies as foreign_company', async () => {
      const invoice = fakeInvoice();
      mockInvoiceModel.findByPk.mockResolvedValue(invoice);
      mockProfileModel.findOne.mockResolvedValue(
        fakeProfile({ isCompany: true, country: 'DE' }),
      );
      mockSubModel.findOne.mockResolvedValue(null);
      mockBillingo.createPartner.mockResolvedValue({ id: 103 });
      mockBillingo.createDocument.mockResolvedValue({ id: 9, invoice_number: 'GP-2026/009' });

      await service.issueForLocalInvoice('inv-1');
      expect(mockBillingo.createPartner).toHaveBeenCalledWith(
        expect.objectContaining({ tax_type: 'foreign_company' }),
      );
    });
  });

  describe('line item name from subscription', () => {
    it('includes tier, interval, and period dates when the subscription has them', async () => {
      const invoice = fakeInvoice();
      mockInvoiceModel.findByPk.mockResolvedValue(invoice);
      mockProfileModel.findOne.mockResolvedValue(
        fakeProfile({ providerPartnerId: '1' }),
      );
      mockSubModel.findOne.mockResolvedValue({
        tier: 'pro',
        billingInterval: 'month',
        currentPeriodStart: new Date('2026-04-01'),
        currentPeriodEnd: new Date('2026-05-01'),
      });
      mockBillingo.createDocument.mockResolvedValue({ id: 10, invoice_number: 'GP-2026/010' });

      await service.issueForLocalInvoice('inv-1');

      const docReq = mockBillingo.createDocument.mock.calls[0][0];
      expect(docReq.items[0].name).toMatch(/Goat Pilot Pro — havi előfizetés/);
    });

    it('falls back to the no-period label when the subscription has no dates', async () => {
      const invoice = fakeInvoice();
      mockInvoiceModel.findByPk.mockResolvedValue(invoice);
      mockProfileModel.findOne.mockResolvedValue(fakeProfile({ providerPartnerId: '1' }));
      mockSubModel.findOne.mockResolvedValue({
        tier: 'starter',
        billingInterval: 'year',
        currentPeriodStart: null,
        currentPeriodEnd: null,
      });
      mockBillingo.createDocument.mockResolvedValue({ id: 11, invoice_number: 'GP-2026/011' });

      await service.issueForLocalInvoice('inv-1');

      const docReq = mockBillingo.createDocument.mock.calls[0][0];
      expect(docReq.items[0].name).toBe('Goat Pilot Starter — éves előfizetés');
    });

    it('falls back to the generic label when there is no subscription at all', async () => {
      const invoice = fakeInvoice();
      mockInvoiceModel.findByPk.mockResolvedValue(invoice);
      mockProfileModel.findOne.mockResolvedValue(fakeProfile({ providerPartnerId: '1' }));
      mockSubModel.findOne.mockResolvedValue(null);
      mockBillingo.createDocument.mockResolvedValue({ id: 12, invoice_number: 'GP-2026/012' });

      await service.issueForLocalInvoice('inv-1');

      const docReq = mockBillingo.createDocument.mock.calls[0][0];
      expect(docReq.items[0].name).toBe('Goat Pilot előfizetés');
    });
  });

  describe('Billingo error handling', () => {
    it('re-throws a permanent BillingoApiError without retrying', async () => {
      const invoice = fakeInvoice();
      mockInvoiceModel.findByPk.mockResolvedValue(invoice);
      mockProfileModel.findOne.mockResolvedValue(fakeProfile({ providerPartnerId: '1' }));
      mockSubModel.findOne.mockResolvedValue(null);
      mockBillingo.createDocument.mockRejectedValue(
        new BillingoApiError(400, { error: 'bad' }, 'POST /documents'),
      );

      await expect(service.issueForLocalInvoice('inv-1')).rejects.toBeInstanceOf(
        BillingoApiError,
      );
      expect(invoice.update).not.toHaveBeenCalled();
    });

    it('re-throws a transient BillingoApiError so BullMQ can retry', async () => {
      const invoice = fakeInvoice();
      mockInvoiceModel.findByPk.mockResolvedValue(invoice);
      mockProfileModel.findOne.mockResolvedValue(fakeProfile({ providerPartnerId: '1' }));
      mockSubModel.findOne.mockResolvedValue(null);
      const err = new BillingoApiError(503, { error: 'down' }, 'POST /documents');
      mockBillingo.createDocument.mockRejectedValue(err);

      await expect(service.issueForLocalInvoice('inv-1')).rejects.toBe(err);
      expect(err.isRetryable).toBe(true);
    });
  });
});
