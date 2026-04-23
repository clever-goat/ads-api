import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { BillingProfileService } from '../../../src/billing/billing-profile.service';
import { BillingProfile } from '../../../src/billing/billing-profile.model';
import { Group } from '../../../src/groups/group.model';

describe('BillingProfileService', () => {
  let service: BillingProfileService;

  const mockProfileModel = {
    findOne: jest.fn(),
    create: jest.fn(),
  };
  const mockGroupModel = { findByPk: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockGroupModel.findByPk.mockResolvedValue({ id: 'grp-1', organizationId: 'org-1' });

    const module = await Test.createTestingModule({
      providers: [
        BillingProfileService,
        { provide: getModelToken(BillingProfile), useValue: mockProfileModel },
        { provide: getModelToken(Group), useValue: mockGroupModel },
      ],
    }).compile();

    service = module.get(BillingProfileService);
  });

  const validDto = {
    legalName: 'CleverGoat Kft.',
    isCompany: true,
    country: 'HU',
    postalCode: '1051',
    city: 'Budapest',
    addressLine: 'Bajcsy-Zsilinszky út 12.',
    email: 'billing@clevergoat.hu',
    taxNumber: '12345678-1-42',
  };

  describe('findByGroup', () => {
    it('returns the profile for the resolved organization', async () => {
      const profile = { id: 'bp-1', organizationId: 'org-1' };
      mockProfileModel.findOne.mockResolvedValue(profile);

      const result = await service.findByGroup('grp-1');

      expect(result).toBe(profile);
      expect(mockProfileModel.findOne).toHaveBeenCalledWith({
        where: { organizationId: 'org-1' },
      });
    });

    it('returns null when no profile exists', async () => {
      mockProfileModel.findOne.mockResolvedValue(null);
      const result = await service.findByGroup('grp-1');
      expect(result).toBeNull();
    });

    it('throws NotFoundException when group does not exist', async () => {
      mockGroupModel.findByPk.mockResolvedValue(null);
      await expect(service.findByGroup('grp-x')).rejects.toThrow(NotFoundException);
    });
  });

  describe('upsertByGroup', () => {
    it('creates a new profile when none exists', async () => {
      mockProfileModel.findOne.mockResolvedValue(null);
      mockProfileModel.create.mockResolvedValue({ id: 'bp-new', ...validDto, organizationId: 'org-1' });

      const result = await service.upsertByGroup('grp-1', validDto);

      expect(mockProfileModel.create).toHaveBeenCalledWith({
        ...validDto,
        organizationId: 'org-1',
      });
      expect(result.id).toBe('bp-new');
    });

    it('updates existing profile', async () => {
      const update = jest.fn().mockResolvedValue(undefined);
      const existing = { id: 'bp-1', organizationId: 'org-1', update };
      mockProfileModel.findOne.mockResolvedValue(existing);

      const result = await service.upsertByGroup('grp-1', validDto);

      expect(update).toHaveBeenCalledWith(validDto);
      expect(mockProfileModel.create).not.toHaveBeenCalled();
      expect(result).toBe(existing);
    });

    it('throws NotFoundException when group does not exist', async () => {
      mockGroupModel.findByPk.mockResolvedValue(null);
      await expect(service.upsertByGroup('grp-x', validDto)).rejects.toThrow(NotFoundException);
    });
  });

  describe('getCheckoutReadiness', () => {
    it('returns ready=true when the org has a billing profile', async () => {
      mockProfileModel.findOne.mockResolvedValue({ id: 'bp-1' });
      const result = await service.getCheckoutReadiness('grp-1');
      expect(result).toEqual({ ready: true, missingReason: null });
    });

    it('returns ready=false with no_profile reason when the profile is missing', async () => {
      mockProfileModel.findOne.mockResolvedValue(null);
      const result = await service.getCheckoutReadiness('grp-1');
      expect(result).toEqual({ ready: false, missingReason: 'no_profile' });
    });
  });
});
