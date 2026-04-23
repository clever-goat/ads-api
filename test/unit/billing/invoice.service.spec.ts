import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { InvoiceService } from '../../../src/billing/invoice.service';
import { Invoice } from '../../../src/billing/invoice.model';
import { Group } from '../../../src/groups/group.model';

describe('InvoiceService', () => {
  let service: InvoiceService;

  const mockInvoiceModel = {
    findAll: jest.fn(),
    findOne: jest.fn(),
  };
  const mockGroupModel = { findByPk: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockGroupModel.findByPk.mockResolvedValue({ id: 'grp-1', organizationId: 'org-1' });

    const module = await Test.createTestingModule({
      providers: [
        InvoiceService,
        { provide: getModelToken(Invoice), useValue: mockInvoiceModel },
        { provide: getModelToken(Group), useValue: mockGroupModel },
      ],
    }).compile();

    service = module.get(InvoiceService);
  });

  describe('listByGroup', () => {
    it('lists invoices for the resolved organization, ordered by date desc', async () => {
      const invoices = [{ id: 'inv-1' }, { id: 'inv-2' }];
      mockInvoiceModel.findAll.mockResolvedValue(invoices);

      const result = await service.listByGroup('grp-1');

      expect(result).toBe(invoices);
      expect(mockInvoiceModel.findAll).toHaveBeenCalledWith({
        where: { organizationId: 'org-1' },
        order: [['issuedAt', 'DESC'], ['createdAt', 'DESC']],
      });
    });

    it('throws when group not found', async () => {
      mockGroupModel.findByPk.mockResolvedValue(null);
      await expect(service.listByGroup('grp-x')).rejects.toThrow(NotFoundException);
    });
  });

  describe('findOneForGroup', () => {
    it('returns invoice when it belongs to the group', async () => {
      const invoice = { id: 'inv-1', organizationId: 'org-1' };
      mockInvoiceModel.findOne.mockResolvedValue(invoice);

      const result = await service.findOneForGroup('grp-1', 'inv-1');
      expect(result).toBe(invoice);
    });

    it('throws when invoice not found', async () => {
      mockInvoiceModel.findOne.mockResolvedValue(null);
      await expect(service.findOneForGroup('grp-1', 'inv-x')).rejects.toThrow(NotFoundException);
    });
  });
});
