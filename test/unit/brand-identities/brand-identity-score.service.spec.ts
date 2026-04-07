import { BrandIdentityScoreService } from '../../../src/brand-identities/brand-identity-score.service';

describe('BrandIdentityScoreService', () => {
  let service: BrandIdentityScoreService;

  beforeEach(() => {
    service = new BrandIdentityScoreService();
  });

  it('returns 0 for empty config', () => {
    const result = service.calculate({});
    expect(result.overallScore).toBe(0);
    expect(result.tips.length).toBeGreaterThan(0);
  });

  it('scores basics section', () => {
    const config = {
      brandContext: {
        description: 'CleverGoat is an AI marketing company',
        products: ['Goat Pilot', 'Smart Ads'],
        uvp: 'Unique AI content platform in the market',
        painPoints: 'No time to create social media content',
      },
    };
    const result = service.calculate(config, 'AI-first social media platform');

    expect(result.breakdown.basics).toBeGreaterThanOrEqual(17);
  });

  it('scores audience section', () => {
    const config = {
      audience: {
        persona: 'Small business owners managing their own social media',
        demographics: { age: '25-45', role: 'entrepreneur' },
        interests: ['marketing', 'AI', 'productivity'],
        language: { formal: false, jargon: 'moderate' },
      },
    };
    const result = service.calculate(config);

    expect(result.breakdown.audience).toBe(20);
  });

  it('scores tone section from onboarding preset', () => {
    const config = {
      toneProfile: { humor: 50, formality: 30, enthusiasm: 75 },
      emojiPolicy: { enabled: true, style: 'moderate' },
      hashtagPolicy: { enabled: true, maxPerPost: 5 },
      formatPreferences: { structure: 'story' },
    };
    const result = service.calculate(config);

    expect(result.breakdown.tone).toBe(15);
  });

  it('scores content pillars and CTAs', () => {
    const config = {
      contentPillars: [
        { name: 'Industry trends', weight: 40 },
        { name: 'Behind the scenes', weight: 30 },
        { name: 'How-to tippek', weight: 30 },
      ],
      ctaLibrary: ['Visit us', 'Write in comments'],
      dosAndDonts: { dos: ['Start with a question'], donts: ['No clickbait'] },
      competitors: ['competitor.hu'],
    };
    const result = service.calculate(config);

    expect(result.breakdown.content).toBe(15);
  });

  it('scores examples with posts and website import', () => {
    const config = {
      examplePosts: [
        { platform: 'linkedin', text: 'Post 1' },
        { platform: 'linkedin', text: 'Post 2' },
        { platform: 'facebook', text: 'Post 3' },
      ],
      importedContent: {
        websiteUrl: 'https://clevergoat.com',
        extractedData: { description: 'CleverGoat is...' },
      },
    };
    const result = service.calculate(config);

    expect(result.breakdown.examples).toBe(17); // 5+5+3+4
  });

  it('scores visual references', () => {
    const config = {
      visualReferences: {
        logo: 'https://cdn.example.com/logo.png',
        colors: ['#000', '#fff', '#2563EB'],
        styleNotes: 'Minimalist, modern design',
      },
    };
    const result = service.calculate(config);

    expect(result.breakdown.visual).toBe(10);
  });

  it('returns max 100 for fully filled config', () => {
    const config = {
      brandContext: {
        description: 'Full description of the company and what we do',
        products: ['Goat Pilot'],
        uvp: 'Unique AI social media platform',
        painPoints: 'No time to create content',
      },
      audience: {
        persona: 'Small business owners',
        demographics: { age: '25-45' },
        interests: ['marketing'],
        language: { formal: false },
      },
      toneProfile: { humor: 50, formality: 30, enthusiasm: 75 },
      emojiPolicy: { enabled: true },
      hashtagPolicy: { enabled: true },
      formatPreferences: { structure: 'story' },
      contentPillars: [
        { name: 'Trend', weight: 40 },
        { name: 'BTS', weight: 30 },
        { name: 'Tips', weight: 30 },
      ],
      ctaLibrary: ['CTA 1'],
      dosAndDonts: { dos: ['do'], donts: ['dont'] },
      competitors: ['comp.hu'],
      examplePosts: [{ text: '1' }, { text: '2' }, { text: '3' }, { text: '4' }, { text: '5' }],
      importedContent: { websiteUrl: 'https://x.com', extractedData: { a: 1 } },
      visualReferences: { logo: 'url', colors: ['#000'], styleNotes: 'Minimal' },
    };
    const result = service.calculate(config, 'One liner here');

    expect(result.overallScore).toBe(100);
    expect(result.tips.length).toBe(0);
  });

  it('generates relevant tips for missing sections', () => {
    const result = service.calculate({});

    expect(result.tips).toEqual(
      expect.arrayContaining([
        expect.stringContaining('cégleírást'),
        expect.stringContaining('célközönség'),
      ]),
    );
  });

  it('caps tips at 5', () => {
    const result = service.calculate({});
    expect(result.tips.length).toBeLessThanOrEqual(5);
  });
});
