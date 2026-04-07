import { Test } from '@nestjs/testing';
import { UsageService } from '../../../src/usage/usage.service';
import { BillingService } from '../../../src/billing/billing.service';

describe('UsageService', () => {
  let service: UsageService;
  const mockBillingService = { getUsageSummary: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        UsageService,
        { provide: BillingService, useValue: mockBillingService },
      ],
    }).compile();

    service = module.get(UsageService);
  });

  it('delegates to BillingService.getUsageSummary', async () => {
    const mockResult = {
      tier: 'free',
      monthly: { used: 3, limit: 15 },
      dailyGenerations: { used: 5, limit: 10 },
      connections: { used: 0, limit: 2 },
      projects: { used: 1, limit: 1 },
    };
    mockBillingService.getUsageSummary.mockResolvedValue(mockResult);

    const result = await service.getUsage('grp-1', 'user-1');

    expect(mockBillingService.getUsageSummary).toHaveBeenCalledWith('grp-1');
    expect(result).toEqual(mockResult);
  });
});
