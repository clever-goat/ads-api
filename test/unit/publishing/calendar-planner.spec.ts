import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { CalendarPlannerService } from '../../../src/publishing/calendar-planner.service';
import { AiService } from '../../../src/ai/ai.service';
import { BrandIdentity } from '../../../src/brand-identities/brand-identity.model';
import { ContentPlan } from '../../../src/content-plans/content-plan.model';

describe('CalendarPlannerService', () => {
  let service: CalendarPlannerService;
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
        CalendarPlannerService,
        { provide: AiService, useValue: mockAiService },
        { provide: getModelToken(BrandIdentity), useValue: mockBrandIdentityModel },
      ],
    }).compile();

    service = module.get(CalendarPlannerService);
  });

  const mockPlan = {
    id: 'plan-1',
    groupId: 'group-1',
    brandIdentityId: 'bi-1',
    channelTargets: ['facebook', 'linkedin'],
    rules: {
      topics: [{ name: 'AI', weight: 60 }, { name: 'Marketing', weight: 40 }],
      style: 'professional',
      length: 'medium',
    },
  } as unknown as ContentPlan;

  const mockBI = {
    id: 'bi-1',
    oneLiner: 'AI-first marketing platform',
    config: {
      brandContext: { description: 'Innovative marketing tool', products: ['Goat Pilot'] },
      audience: { persona: 'Marketing managers', interests: ['social media'] },
      toneProfile: { humor: 30, formality: 70, enthusiasm: 60 },
    },
  };

  it('returns topic plans from AI', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: [
        { topic: 'AI marketing', angle: '5 tips listicle' },
        { topic: 'LinkedIn growth', angle: 'Personal story' },
      ],
    });

    const result = await service.plan(mockPlan, 2);

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ topic: 'AI marketing', angle: '5 tips listicle' });
    expect(mockAiService.generateStructuredJson).toHaveBeenCalledTimes(1);
  });

  it('returns empty array when count is 0', async () => {
    const result = await service.plan(mockPlan, 0);
    expect(result).toEqual([]);
    expect(mockAiService.generateStructuredJson).not.toHaveBeenCalled();
  });

  it('returns empty array when brand identity not found', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(null);
    const result = await service.plan(mockPlan, 5);
    expect(result).toEqual([]);
  });

  it('returns empty array when AI returns null', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue(null);

    const result = await service.plan(mockPlan, 5);
    expect(result).toEqual([]);
  });

  it('returns empty array when AI returns invalid structure', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({ data: 'wrong' });

    const result = await service.plan(mockPlan, 5);
    expect(result).toEqual([]);
  });

  it('filters out entries without topic or angle', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: [
        { topic: 'Good one', angle: 'Valid angle' },
        { topic: '', angle: 'Missing topic' },
        { topic: 'Missing angle', angle: '' },
        { topic: 'Another good', angle: 'Also valid' },
      ],
    });

    const result = await service.plan(mockPlan, 5);
    expect(result).toHaveLength(2);
    expect(result[0].topic).toBe('Good one');
    expect(result[1].topic).toBe('Another good');
  });

  it('limits results to requested count', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: Array.from({ length: 10 }, (_, i) => ({
        topic: `Topic ${i}`,
        angle: `Angle ${i}`,
      })),
    });

    const result = await service.plan(mockPlan, 3);
    expect(result).toHaveLength(3);
  });

  it('includes brand context in AI prompt', async () => {
    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({ posts: [] });

    await service.plan(mockPlan, 5);

    const userPrompt = mockAiService.generateStructuredJson.mock.calls[0][1] as string;
    expect(userPrompt).toContain('EXACTLY 5');
    expect(userPrompt).toContain('AI-first marketing platform');
    expect(userPrompt).toContain('Innovative marketing tool');
    expect(userPrompt).toContain('Marketing managers');
    expect(userPrompt).toContain('AI (60%)');
    expect(userPrompt).toContain('professional');
  });

  it('includes performance insights and examples when available', async () => {
    const richBI = {
      ...mockBI,
      config: {
        ...mockBI.config,
        performanceInsights: { bestTopics: ['AI', 'Growth'], bestFormats: ['list'] },
        examplePosts: [{ platform: 'linkedin', text: 'Example post' }],
        competitors: ['CompetitorA'],
      },
    };
    mockBrandIdentityModel.findByPk.mockResolvedValue(richBI);
    mockAiService.generateStructuredJson.mockResolvedValue({ posts: [] });

    await service.plan(mockPlan, 3);

    const userPrompt = mockAiService.generateStructuredJson.mock.calls[0][1] as string;
    expect(userPrompt).toContain('LESSONS LEARNED');
    expect(userPrompt).toContain('AI, Growth');
    expect(userPrompt).toContain('Example post');
    expect(userPrompt).toContain('CompetitorA');
  });

  it('includes dos/donts and CTA library when available', async () => {
    const planWithRules = {
      ...mockPlan,
      rules: {
        topics: [{ name: 'AI', weight: 100 }],
        dosAndDonts: { dos: ['Use emojis'], donts: ['No jargon'] },
        ctaLibrary: [{ text: 'Sign up now' }, { text: 'Learn more' }],
        customInstructions: 'Keep it casual',
        excludeTopics: ['Politics'],
      },
    } as unknown as ContentPlan;

    mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
    mockAiService.generateStructuredJson.mockResolvedValue({ posts: [] });

    await service.plan(planWithRules, 3);

    const userPrompt = mockAiService.generateStructuredJson.mock.calls[0][1] as string;
    expect(userPrompt).toContain('Use emojis');
    expect(userPrompt).toContain('No jargon');
    expect(userPrompt).toContain('Sign up now');
    expect(userPrompt).toContain('Keep it casual');
    expect(userPrompt).toContain('Politics');
  });

  it('handles minimal brand identity config', async () => {
    const minimalBI = { id: 'bi-1', oneLiner: null, config: {} };
    mockBrandIdentityModel.findByPk.mockResolvedValue(minimalBI);
    mockAiService.generateStructuredJson.mockResolvedValue({
      posts: [{ topic: 'T', angle: 'A' }],
    });

    const result = await service.plan(mockPlan, 1);
    expect(result).toHaveLength(1);
  });

  describe('goal strategy injection', () => {
    it.each(['awareness', 'education', 'conversion', 'engagement', 'launch'] as const)(
      'includes a goal-specific hint for %s',
      async (goal) => {
        mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
        mockAiService.generateStructuredJson.mockResolvedValue({ posts: [] });

        await service.plan({ ...mockPlan, goal } as any, 3);
        const userPrompt = mockAiService.generateStructuredJson.mock.calls[0][1] as string;
        expect(userPrompt).toContain('CAMPAIGN GOAL');
      },
    );

    it('omits the goal block for "general" / missing goal', async () => {
      mockBrandIdentityModel.findByPk.mockResolvedValue(mockBI);
      mockAiService.generateStructuredJson.mockResolvedValue({ posts: [] });

      await service.plan({ ...mockPlan, goal: 'general' } as any, 3);
      const userPrompt = mockAiService.generateStructuredJson.mock.calls[0][1] as string;
      expect(userPrompt).not.toContain('CAMPAIGN GOAL');
    });
  });
});
