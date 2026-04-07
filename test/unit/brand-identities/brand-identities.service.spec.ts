import { Test } from '@nestjs/testing';
import { NotFoundException, ForbiddenException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { BrandIdentitiesService } from '../../../src/brand-identities/brand-identities.service';
import { BrandIdentity } from '../../../src/brand-identities/brand-identity.model';
import { BrandIdentityScore } from '../../../src/brand-identities/brand-identity-score.model';
import { BrandIdentityScoreService } from '../../../src/brand-identities/brand-identity-score.service';
import { AiService } from '../../../src/ai/ai.service';

describe('BrandIdentitiesService', () => {
  let service: BrandIdentitiesService;

  const mockBiModel = {
    findAll: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
  };
  const mockScoreModel = {
    upsert: jest.fn(),
  };

  const mockScoreService = {
    calculate: jest.fn().mockReturnValue({
      overallScore: 45,
      breakdown: { basics: 15, audience: 10, tone: 10, content: 5, examples: 3, visual: 2 },
      tips: ['Add target audience'],
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        BrandIdentitiesService,
        { provide: getModelToken(BrandIdentity), useValue: mockBiModel },
        { provide: getModelToken(BrandIdentityScore), useValue: mockScoreModel },
        { provide: BrandIdentityScoreService, useValue: mockScoreService },
        { provide: AiService, useValue: { extractBrandFromWebsite: jest.fn() } },
      ],
    }).compile();

    service = module.get(BrandIdentitiesService);
  });

  describe('findOne', () => {
    it('returns brand identity with score', async () => {
      const bi = { id: 'bi-1', groupId: 'grp-1', config: {}, score: { overallScore: 45 } };
      mockBiModel.findOne.mockResolvedValue(bi);

      const result = await service.findOne('bi-1', 'grp-1');
      expect(result).toBe(bi);
    });

    it('throws NotFoundException if not found', async () => {
      mockBiModel.findOne.mockResolvedValue(null);
      await expect(service.findOne('bi-999', 'grp-1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    it('deep merges config and recalculates score', async () => {
      const existingBi = {
        id: 'bi-1',
        groupId: 'grp-1',
        config: { toneProfile: { humor: 50, formality: 30, enthusiasm: 75 }, emojiPolicy: { enabled: true } },
        oneLiner: 'test',
        update: jest.fn(),
      };
      mockBiModel.findOne.mockResolvedValue(existingBi);
      mockScoreModel.upsert.mockResolvedValue([{ overallScore: 55 }]);

      await service.update('bi-1', 'grp-1', {
        config: { toneProfile: { humor: 70 }, brandContext: { description: 'New desc' } },
      });

      // Check deep merge happened
      const updateCall = existingBi.update.mock.calls[0][0];
      expect(updateCall.config.toneProfile.humor).toBe(70);
      expect(updateCall.config.toneProfile.formality).toBe(30); // Preserved
      expect(updateCall.config.emojiPolicy.enabled).toBe(true); // Preserved
      expect(updateCall.config.brandContext.description).toBe('New desc'); // Added

      // Score recalculated
      expect(mockScoreService.calculate).toHaveBeenCalled();
      expect(mockScoreModel.upsert).toHaveBeenCalled();
    });

    it('unsets other defaults when setting isDefault', async () => {
      const bi = { id: 'bi-1', groupId: 'grp-1', config: {}, oneLiner: null, update: jest.fn() };
      mockBiModel.findOne.mockResolvedValue(bi);
      mockScoreModel.upsert.mockResolvedValue([{}]);

      await service.update('bi-1', 'grp-1', { isDefault: true });

      expect(mockBiModel.update).toHaveBeenCalledWith(
        { isDefault: false },
        { where: { groupId: 'grp-1' } },
      );
      expect(bi.update).toHaveBeenCalledWith(expect.objectContaining({ isDefault: true }));
    });
  });

  describe('delete', () => {
    it('deletes non-default brand identity', async () => {
      const bi = { id: 'bi-1', groupId: 'grp-1', isDefault: false, destroy: jest.fn() };
      mockBiModel.findOne.mockResolvedValue(bi);

      await service.delete('bi-1', 'grp-1');
      expect(bi.destroy).toHaveBeenCalled();
    });

    it('throws ForbiddenException when deleting default', async () => {
      const bi = { id: 'bi-1', groupId: 'grp-1', isDefault: true };
      mockBiModel.findOne.mockResolvedValue(bi);

      await expect(service.delete('bi-1', 'grp-1')).rejects.toThrow(ForbiddenException);
    });
  });
});
