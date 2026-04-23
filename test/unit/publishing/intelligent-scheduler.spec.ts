import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { IntelligentSchedulerService } from '../../../src/publishing/intelligent-scheduler.service';
import { AiService } from '../../../src/ai/ai.service';
import { BrandIdentity } from '../../../src/brand-identities/brand-identity.model';
import { ContentPlan } from '../../../src/content-plans/content-plan.model';

describe('IntelligentSchedulerService', () => {
  let service: IntelligentSchedulerService;

  const mockAiService = {
    generateStructuredJson: jest.fn(),
  };
  const mockBrandIdentityModel = {
    findByPk: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        IntelligentSchedulerService,
        { provide: AiService, useValue: mockAiService },
        { provide: getModelToken(BrandIdentity), useValue: mockBrandIdentityModel },
      ],
    }).compile();

    service = module.get(IntelligentSchedulerService);
  });

  // 60 days in the future so dates always pass the "in the past" filter
  const futureDate = (offsetDays: number) => {
    const d = new Date();
    d.setDate(d.getDate() + 60 + offsetDays);
    return d.toISOString().split('T')[0];
  };

  const mockPlan = {
    id: 'plan-1',
    groupId: 'group-1',
    brandIdentityId: 'bi-1',
    channelTargets: ['linkedin', 'facebook'],
    startDate: futureDate(0),
    endDate: futureDate(30),
    goal: 'awareness',
    rules: { topics: [{ name: 'AI', weight: 60 }] },
    cadence: { activeDays: [1, 2, 3], activeHours: { start: '09:00', end: '17:00' } },
  } as unknown as ContentPlan;

  const mockBI = {
    id: 'bi-1',
    oneLiner: 'AI marketing platform',
    config: {
      brandContext: { description: 'Test brand', products: ['Tool'] },
      audience: { persona: 'Marketing managers', interests: ['social'] },
      toneProfile: { humor: 30, formality: 70, enthusiasm: 60 },
    },
  };

  it('returns parsed posts from AI response', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: [
        {
          date: futureDate(2),
          time: '09:30',
          platform: 'linkedin',
          topic: 'Trendek',
          angle: 'B2B csapatok új munkamódszerei.',
          reasoning: 'Kedd reggel a B2B legaktívabb időszaka.',
        },
        {
          date: futureDate(5),
          time: '14:00',
          platform: 'facebook',
          topic: 'Termék',
          angle: 'Bemutatjuk az új funkciót.',
          reasoning: 'Délutáni Facebook engagement csúcs.',
        },
      ],
    });

    const result = await service.plan(mockPlan, 5);

    expect(result).toHaveLength(2);
    expect(result[0].topic).toBe('Trendek');
    expect(result[0].platform).toBe('linkedin');
    expect(result[0].scheduledFor).toBeInstanceOf(Date);
    expect(result[0].reasoning).toContain('B2B');
    expect(mockAiService.generateStructuredJson).toHaveBeenCalledTimes(1);
  });

  it('returns empty when targetCount is 0', async () => {
    const result = await service.plan(mockPlan, 0);
    expect(result).toEqual([]);
    expect(mockAiService.generateStructuredJson).not.toHaveBeenCalled();
  });

  it('returns empty when plan has no startDate', async () => {
    const result = await service.plan({ ...mockPlan, startDate: null } as any, 5);
    expect(result).toEqual([]);
  });

  it('returns empty when brand identity not found', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(null);
    const result = await service.plan(mockPlan, 5);
    expect(result).toEqual([]);
  });

  it('returns empty when plan has no platforms', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    const result = await service.plan({ ...mockPlan, channelTargets: [] } as any, 5);
    expect(result).toEqual([]);
  });

  it('filters out posts with invalid time format', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: [
        { date: futureDate(2), time: '25:99', platform: 'linkedin', topic: 'A', angle: 'a' },
        { date: futureDate(3), time: '09:30', platform: 'linkedin', topic: 'B', angle: 'b' },
      ],
    });

    const result = await service.plan(mockPlan, 5);
    expect(result).toHaveLength(1);
    expect(result[0].topic).toBe('B');
  });

  it('filters out posts with unknown platform', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: [
        { date: futureDate(2), time: '09:30', platform: 'instagram', topic: 'A', angle: 'a' },
        { date: futureDate(3), time: '09:30', platform: 'facebook', topic: 'B', angle: 'b' },
      ],
    });

    const result = await service.plan(mockPlan, 5);
    expect(result).toHaveLength(1);
    expect(result[0].platform).toBe('facebook');
  });

  it('filters out posts outside the date range', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: [
        { date: futureDate(-10), time: '09:30', platform: 'linkedin', topic: 'X', angle: 'x' },
        { date: futureDate(100), time: '09:30', platform: 'linkedin', topic: 'Y', angle: 'y' },
        { date: futureDate(5), time: '09:30', platform: 'linkedin', topic: 'Z', angle: 'z' },
      ],
    });

    const result = await service.plan(mockPlan, 5);
    expect(result).toHaveLength(1);
    expect(result[0].topic).toBe('Z');
  });

  it('sorts posts chronologically and trims to target count', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: [
        { date: futureDate(20), time: '09:30', platform: 'linkedin', topic: 'A', angle: 'a' },
        { date: futureDate(2), time: '09:30', platform: 'linkedin', topic: 'B', angle: 'b' },
        { date: futureDate(10), time: '09:30', platform: 'linkedin', topic: 'C', angle: 'c' },
        { date: futureDate(15), time: '09:30', platform: 'linkedin', topic: 'D', angle: 'd' },
      ],
    });

    const result = await service.plan(mockPlan, 2);
    expect(result).toHaveLength(2);
    expect(result[0].topic).toBe('B'); // earliest
    expect(result[1].topic).toBe('C'); // second earliest
  });

  it('returns empty when AI returns invalid structure', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({ data: 'wrong' });

    const result = await service.plan(mockPlan, 5);
    expect(result).toEqual([]);
  });

  it('includes brand context and goal in user prompt', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({ posts: [] });

    await service.plan(mockPlan, 5);

    const userPrompt = mockAiService.generateStructuredJson.mock.calls[0][1] as string;
    expect(userPrompt).toContain('EXACTLY 5');
    expect(userPrompt).toContain('AI marketing platform');
    expect(userPrompt).toContain('Marketing managers');
    expect(userPrompt).toContain('CAMPAIGN GOAL');
    expect(userPrompt).toContain('linkedin, facebook');
  });

  it('returns [] when AI returns null entirely', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue(null);

    const result = await service.plan(mockPlan, 5);
    expect(result).toEqual([]);
  });

  it('drops non-object items in the AI response defensively', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: [
        'not an object',
        null,
        { date: futureDate(2), time: '09:30', platform: 'linkedin', topic: 'A', angle: 'a' },
      ],
    });

    const result = await service.plan(mockPlan, 5);
    expect(result).toHaveLength(1);
  });

  it('drops items missing any required field', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: [
        { date: futureDate(2), time: '09:30', platform: 'linkedin', topic: 'A' }, // no angle
        { date: futureDate(3), time: '09:30', platform: 'linkedin', angle: 'a' }, // no topic
        { time: '09:30', platform: 'linkedin', topic: 'A', angle: 'a' }, // no date
        { date: futureDate(4), time: '09:30', platform: 'linkedin', topic: 'ok', angle: 'ok' },
      ],
    });

    const result = await service.plan(mockPlan, 5);
    expect(result).toHaveLength(1);
    expect(result[0].topic).toBe('ok');
  });

  it('drops items whose date fails Date parsing', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: [
        { date: 'not-a-date', time: '09:30', platform: 'linkedin', topic: 'A', angle: 'a' },
        { date: futureDate(2), time: '09:30', platform: 'linkedin', topic: 'B', angle: 'b' },
      ],
    });

    const result = await service.plan(mockPlan, 5);
    expect(result).toHaveLength(1);
    expect(result[0].topic).toBe('B');
  });

  it('drops items scheduled in the past', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    // Use a plan whose startDate is actually in the past so we can return
    // both past and future items — the `<= now` filter drops the past one.
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const longAgoPlan = {
      ...mockPlan,
      startDate: '2020-01-01',
      endDate: futureDate(30),
    } as any;
    const pastIso = yesterday.toISOString().split('T')[0];

    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: [
        { date: pastIso, time: '09:30', platform: 'linkedin', topic: 'past', angle: 'past' },
        { date: futureDate(5), time: '09:30', platform: 'linkedin', topic: 'future', angle: 'future' },
      ],
    });

    const result = await service.plan(longAgoPlan, 5);
    expect(result).toHaveLength(1);
    expect(result[0].topic).toBe('future');
  });

  describe('goal strategy', () => {
    it.each(['awareness', 'education', 'conversion', 'engagement', 'launch'] as const)(
      'includes goal-specific strategy hint for %s',
      async (goal) => {
        mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
        mockAiService.generateStructuredJson.mockResolvedValue({ posts: [] });

        await service.plan({ ...mockPlan, goal } as any, 5);
        const userPrompt = mockAiService.generateStructuredJson.mock.calls[0][1] as string;
        expect(userPrompt).toContain('CAMPAIGN GOAL');
      },
    );

    it('omits the goal block for "general" / missing goal', async () => {
      mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
      mockAiService.generateStructuredJson.mockResolvedValue({ posts: [] });

      await service.plan({ ...mockPlan, goal: 'general' } as any, 5);
      const userPrompt = mockAiService.generateStructuredJson.mock.calls[0][1] as string;
      expect(userPrompt).not.toContain('CAMPAIGN GOAL');
    });
  });
});
