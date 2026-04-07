import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { getModelToken } from '@nestjs/sequelize';
import { BrandIdentitiesService } from '../../../src/brand-identities/brand-identities.service';
import { BrandIdentity } from '../../../src/brand-identities/brand-identity.model';
import { BrandIdentityScore } from '../../../src/brand-identities/brand-identity-score.model';
import { BrandIdentityScoreService } from '../../../src/brand-identities/brand-identity-score.service';
import { AiService } from '../../../src/ai/ai.service';

// Mock global fetch
const mockFetch = jest.fn();
global.fetch = mockFetch as any;

describe('BrandIdentitiesService — importWebsite', () => {
  let service: BrandIdentitiesService;
  let mockAiService: { extractBrandFromWebsite: jest.Mock };

  const mockBiModel = {
    findOne: jest.fn(),
    findAll: jest.fn(),
    update: jest.fn(),
  };
  const mockScoreModel = { upsert: jest.fn().mockResolvedValue([{}]) };
  const mockScoreService = {
    calculate: jest.fn().mockReturnValue({ overallScore: 50, breakdown: {}, tips: [] }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockAiService = { extractBrandFromWebsite: jest.fn() };

    const module = await Test.createTestingModule({
      providers: [
        BrandIdentitiesService,
        { provide: getModelToken(BrandIdentity), useValue: mockBiModel },
        { provide: getModelToken(BrandIdentityScore), useValue: mockScoreModel },
        { provide: BrandIdentityScoreService, useValue: mockScoreService },
        { provide: AiService, useValue: mockAiService },
      ],
    }).compile();

    service = module.get(BrandIdentitiesService);
  });

  const fakeBi = {
    id: 'bi-1',
    groupId: 'grp-1',
    config: { toneProfile: { humor: 50 } },
    oneLiner: 'test',
    update: jest.fn(),
    score: { overallScore: 15 },
  };

  it('fetches website, extracts brand data, and merges into config', async () => {
    mockBiModel.findOne.mockResolvedValue(fakeBi);
    mockFetch.mockResolvedValue({
      ok: true,
      text: async () => '<html><body><h1>CleverGoat</h1><p>AI marketing platform</p></body></html>',
    });
    mockAiService.extractBrandFromWebsite.mockResolvedValue({
      brandContext: { description: 'CleverGoat is an AI marketing platform', products: ['Goat Pilot'] },
      detectedTone: { humor: 30, formality: 70, enthusiasm: 60 },
    });

    const result = await service.importWebsite('bi-1', 'grp-1', 'https://clevergoat.com');

    expect(result.success).toBe(true);
    expect(result.extracted).toHaveProperty('brandContext');
    expect(mockFetch).toHaveBeenCalledWith('https://clevergoat.com', expect.any(Object));
    expect(mockAiService.extractBrandFromWebsite).toHaveBeenCalled();

    // Config should be deep merged
    const updateCall = fakeBi.update.mock.calls[0][0];
    expect(updateCall.config.toneProfile.humor).toBe(30); // Overwritten by detected tone
    expect(updateCall.config.brandContext.description).toBe('CleverGoat is an AI marketing platform');
    expect(updateCall.config.importedContent.websiteUrl).toBe('https://clevergoat.com');
  });

  it('throws BadRequestException if website is not reachable', async () => {
    mockBiModel.findOne.mockResolvedValue(fakeBi);
    mockFetch.mockResolvedValue({ ok: false, status: 404 });

    await expect(service.importWebsite('bi-1', 'grp-1', 'https://invalid.com'))
      .rejects.toThrow(BadRequestException);
  });

  it('throws BadRequestException if fetch throws', async () => {
    mockBiModel.findOne.mockResolvedValue(fakeBi);
    mockFetch.mockRejectedValue(new Error('Network error'));

    await expect(service.importWebsite('bi-1', 'grp-1', 'https://down.com'))
      .rejects.toThrow(BadRequestException);
  });

  it('throws BadRequestException if AI extraction returns null', async () => {
    mockBiModel.findOne.mockResolvedValue(fakeBi);
    mockFetch.mockResolvedValue({ ok: true, text: async () => '<html>empty</html>' });
    mockAiService.extractBrandFromWebsite.mockResolvedValue(null);

    await expect(service.importWebsite('bi-1', 'grp-1', 'https://empty.com'))
      .rejects.toThrow(BadRequestException);
  });

  it('recalculates score after import', async () => {
    mockBiModel.findOne.mockResolvedValue(fakeBi);
    mockFetch.mockResolvedValue({ ok: true, text: async () => '<html>content</html>' });
    mockAiService.extractBrandFromWebsite.mockResolvedValue({
      brandContext: { description: 'Test' },
    });

    await service.importWebsite('bi-1', 'grp-1', 'https://test.com');

    expect(mockScoreService.calculate).toHaveBeenCalled();
    expect(mockScoreModel.upsert).toHaveBeenCalled();
  });
});
