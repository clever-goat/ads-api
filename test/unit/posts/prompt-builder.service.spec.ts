import { PromptBuilderService } from '../../../src/posts/prompt-builder.service';
import { Platform } from '../../../src/posts/post.model';

describe('PromptBuilderService', () => {
  let service: PromptBuilderService;

  beforeEach(() => {
    service = new PromptBuilderService();
  });

  it('builds a basic prompt with brand context', () => {
    const prompt = service.buildSystemPrompt(
      { brandContext: { description: 'AI marketing company', products: ['Goat Pilot'] } },
      'AI-first platform',
      Platform.LINKEDIN,
    );

    expect(prompt).toContain('AI marketing company');
    expect(prompt).toContain('Goat Pilot');
    expect(prompt).toContain('AI-first platform');
    expect(prompt).toContain('LinkedIn');
    expect(prompt).toContain('MAGYAR NYELVEN');
  });

  it('includes audience details', () => {
    const prompt = service.buildSystemPrompt(
      {
        audience: {
          persona: 'Small business owners',
          demographics: { age: '25-45' },
          interests: ['marketing', 'AI'],
          language: { formal: false, jargon: 'moderate' },
        },
      },
      null,
      Platform.FACEBOOK,
    );

    expect(prompt).toContain('Small business owners');
    expect(prompt).toContain('tegezés');
    expect(prompt).toContain('marketing, AI');
    expect(prompt).toContain('Facebook');
  });

  it('includes tone profile', () => {
    const prompt = service.buildSystemPrompt(
      { toneProfile: { humor: 80, formality: 20, enthusiasm: 90 } },
      null,
      Platform.LINKEDIN,
    );

    expect(prompt).toContain('Humor: 80/100');
    expect(prompt).toContain('Formalitás: 20/100');
    expect(prompt).toContain('Lelkesedés: 90/100');
  });

  it('includes banned phrases and dos/donts', () => {
    const prompt = service.buildSystemPrompt(
      {
        bannedPhrases: ['click here', 'don\'t miss out'],
        dosAndDonts: {
          dos: ['Start with a question'],
          donts: ['No clickbait'],
        },
      },
      null,
      Platform.FACEBOOK,
    );

    expect(prompt).toContain('click here');
    expect(prompt).toContain('Start with a question');
    expect(prompt).toContain('No clickbait');
  });

  it('includes example posts', () => {
    const prompt = service.buildSystemPrompt(
      {
        examplePosts: [
          { platform: 'linkedin', text: 'This is an example post', note: 'Performed well' },
        ],
      },
      null,
      Platform.LINKEDIN,
    );

    expect(prompt).toContain('This is an example post');
    expect(prompt).toContain('Performed well');
  });

  it('includes performance insights', () => {
    const prompt = service.buildSystemPrompt(
      {
        performanceInsights: {
          bestTopics: ['how-to', 'launch'],
          bestFormats: ['listicle'],
        },
      },
      null,
      Platform.LINKEDIN,
    );

    expect(prompt).toContain('how-to, launch');
    expect(prompt).toContain('listicle');
  });

  it('includes emoji policy', () => {
    const prompt = service.buildSystemPrompt(
      { emojiPolicy: { enabled: true, style: 'plenty' } },
      null,
      Platform.FACEBOOK,
    );
    expect(prompt).toContain('Emoji: igen (plenty)');
  });

  it('includes disabled emoji policy', () => {
    const prompt = service.buildSystemPrompt(
      { emojiPolicy: { enabled: false } },
      null,
      Platform.FACEBOOK,
    );
    expect(prompt).toContain('Emoji: nem');
  });

  it('includes hashtag policy with preferred tags', () => {
    const prompt = service.buildSystemPrompt(
      { hashtagPolicy: { enabled: true, maxPerPost: 3, preferred: ['#ai', '#marketing'] } },
      null,
      Platform.LINKEDIN,
    );
    expect(prompt).toContain('Hashtag: igen (max 3)');
    expect(prompt).toContain('#ai, #marketing');
  });

  it('includes disabled hashtag policy', () => {
    const prompt = service.buildSystemPrompt(
      { hashtagPolicy: { enabled: false } },
      null,
      Platform.LINKEDIN,
    );
    expect(prompt).toContain('Hashtag: nem');
  });

  it('includes vocabulary preferred and avoid', () => {
    const prompt = service.buildSystemPrompt(
      { vocabulary: { preferred: ['innovation', 'efficiency'], avoid: ['super', 'fantastic'] } },
      null,
      Platform.FACEBOOK,
    );
    expect(prompt).toContain('innovation, efficiency');
    expect(prompt).toContain('super, fantastic');
  });

  it('includes format preferences', () => {
    const prompt = service.buildSystemPrompt(
      { formatPreferences: { structure: 'listicle' } },
      null,
      Platform.LINKEDIN,
    );
    expect(prompt).toContain('listicle');
  });

  it('includes content pillars', () => {
    const prompt = service.buildSystemPrompt(
      { contentPillars: [{ name: 'Education', weight: 40 }, { name: 'Entertainment', weight: 30 }] },
      null,
      Platform.FACEBOOK,
    );
    expect(prompt).toContain('Education (40%)');
    expect(prompt).toContain('Entertainment (30%)');
  });

  it('includes CTA library', () => {
    const prompt = service.buildSystemPrompt(
      { ctaLibrary: ['Learn more', 'Try for free'] },
      null,
      Platform.LINKEDIN,
    );
    expect(prompt).toContain('Learn more');
    expect(prompt).toContain('Try for free');
  });

  it('includes competitors', () => {
    const prompt = service.buildSystemPrompt(
      { competitors: ['Buffer', 'Hootsuite'] },
      null,
      Platform.FACEBOOK,
    );
    expect(prompt).toContain('Buffer, Hootsuite');
  });

  it('ends with instruction to respond only with post text', () => {
    const prompt = service.buildSystemPrompt({}, null, Platform.LINKEDIN);
    expect(prompt).toContain('KIZÁRÓLAG a poszt szövegével');
  });
});
