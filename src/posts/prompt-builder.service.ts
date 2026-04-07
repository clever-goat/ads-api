import { Injectable } from '@nestjs/common';
import { Platform } from './post.model';
import { PLATFORM_CONFIGS } from '../platform/platform.constants';

interface BrandConfig {
  brandContext?: {
    description?: string;
    products?: string[];
    uvp?: string;
    painPoints?: string;
  };
  audience?: {
    persona?: string;
    demographics?: Record<string, string>;
    interests?: string[];
    language?: { formal?: boolean; jargon?: string };
  };
  toneProfile?: { humor?: number; formality?: number; enthusiasm?: number };
  vocabulary?: { preferred?: string[]; avoid?: string[] };
  bannedPhrases?: string[];
  dosAndDonts?: { dos?: string[]; donts?: string[] };
  emojiPolicy?: { enabled?: boolean; style?: string };
  hashtagPolicy?: { enabled?: boolean; maxPerPost?: number; preferred?: string[] };
  formatPreferences?: { structure?: string; maxLength?: number };
  contentPillars?: { name: string; weight: number }[];
  ctaLibrary?: string[];
  competitors?: string[];
  examplePosts?: { platform?: string; text?: string; note?: string }[];
  performanceInsights?: {
    bestTopics?: string[];
    bestFormats?: string[];
    bestTimes?: Record<string, unknown>;
    audiencePreferences?: Record<string, unknown>;
  };
}

function getPlatformLimits(platform: string): string {
  const config = PLATFORM_CONFIGS[platform];
  if (!config) return `Platform: ${platform}`;
  // AI prompt gets 90% of the real limit — safety margin because LLMs aren't precise with character counting
  const promptLimit = Math.floor(config.charLimit * 0.9);
  return `Platform: ${config.name}\n- MAXIMUM ${promptLimit} karakter (SZIGORÚAN tartsd be!)\n- Optimális hossz: ${config.optimalRange.min}-${config.optimalRange.max} karakter`;
}

@Injectable()
export class PromptBuilderService {
  buildSystemPrompt(config: BrandConfig, oneLiner: string | null, platform: Platform): string {
    const parts: string[] = [];

    parts.push('Te egy social media tartalomkészítő AI vagy. A feladatod: magyar nyelvű, brand-kompatibilis social media posztokat írni.');
    parts.push('FONTOS: Minden tartalmat MAGYAR NYELVEN írj!');
    parts.push('');

    // Brand context
    if (config.brandContext) {
      parts.push('=== BRAND ===');
      if (oneLiner) parts.push(`Egymondatos leírás: ${oneLiner}`);
      if (config.brandContext.description) parts.push(`Cégleírás: ${config.brandContext.description}`);
      if (config.brandContext.products?.length) parts.push(`Termékek/szolgáltatások: ${config.brandContext.products.join(', ')}`);
      if (config.brandContext.uvp) parts.push(`Egyedi értékajánlat: ${config.brandContext.uvp}`);
      if (config.brandContext.painPoints) parts.push(`Megoldott probléma: ${config.brandContext.painPoints}`);
      parts.push('');
    }

    // Audience
    if (config.audience) {
      parts.push('=== CÉLKÖZÖNSÉG ===');
      if (config.audience.persona) parts.push(`Ideális olvasó: ${config.audience.persona}`);
      if (config.audience.demographics) {
        const demo = config.audience.demographics;
        const demoStr = Object.entries(demo).map(([k, v]) => `${k}: ${v}`).join(', ');
        if (demoStr) parts.push(`Demográfia: ${demoStr}`);
      }
      if (config.audience.interests?.length) parts.push(`Érdeklődés: ${config.audience.interests.join(', ')}`);
      if (config.audience.language) {
        parts.push(`Nyelvi stílus: ${config.audience.language.formal ? 'magázás' : 'tegezés'}, szakmai zsargon: ${config.audience.language.jargon ?? 'mérsékelt'}`);
      }
      parts.push('');
    }

    // Tone
    if (config.toneProfile) {
      parts.push('=== HANGNEM ===');
      const t = config.toneProfile;
      parts.push(`Humor: ${t.humor ?? 50}/100, Formalitás: ${t.formality ?? 50}/100, Lelkesedés: ${t.enthusiasm ?? 50}/100`);
    }

    // Emoji & hashtag
    if (config.emojiPolicy) {
      parts.push(`Emoji: ${config.emojiPolicy.enabled ? `igen (${config.emojiPolicy.style ?? 'mérsékelt'})` : 'nem'}`);
    }
    if (config.hashtagPolicy) {
      parts.push(`Hashtag: ${config.hashtagPolicy.enabled ? `igen (max ${config.hashtagPolicy.maxPerPost ?? 5})` : 'nem'}`);
      if (config.hashtagPolicy.preferred?.length) {
        parts.push(`Kedvelt hashtagek: ${config.hashtagPolicy.preferred.join(', ')}`);
      }
    }

    // Vocabulary
    if (config.vocabulary) {
      if (config.vocabulary.preferred?.length) parts.push(`Kedvelt szavak: ${config.vocabulary.preferred.join(', ')}`);
      if (config.vocabulary.avoid?.length) parts.push(`Kerülendő szavak: ${config.vocabulary.avoid.join(', ')}`);
    }
    if (config.bannedPhrases?.length) parts.push(`TILTOTT kifejezések: ${config.bannedPhrases.join(', ')}`);

    // Dos and Don'ts
    if (config.dosAndDonts) {
      if (config.dosAndDonts.dos?.length) parts.push(`\nSZABÁLYOK — IGEN: ${config.dosAndDonts.dos.join('; ')}`);
      if (config.dosAndDonts.donts?.length) parts.push(`SZABÁLYOK — NEM: ${config.dosAndDonts.donts.join('; ')}`);
    }

    // Format
    if (config.formatPreferences) {
      parts.push(`\nFormátum preferencia: ${config.formatPreferences.structure ?? 'story'}`);
    }

    // Content pillars
    if (config.contentPillars?.length) {
      parts.push(`\n=== TARTALOM PILLÉREK ===`);
      config.contentPillars.forEach((p) => parts.push(`- ${p.name} (${p.weight}%)`));
    }

    // CTA
    if (config.ctaLibrary?.length) {
      parts.push(`\nHasználható CTA-k: ${config.ctaLibrary.join('; ')}`);
    }

    // Competitors
    if (config.competitors?.length) {
      parts.push(`\nKonkurensek (különbözz tőlük): ${config.competitors.join(', ')}`);
    }

    // Example posts
    if (config.examplePosts?.length) {
      parts.push('\n=== PÉLDA POSZTOK (ilyen stílusban írj) ===');
      config.examplePosts.slice(0, 5).forEach((ex, i) => {
        parts.push(`${i + 1}. [${ex.platform ?? 'general'}] ${ex.text}`);
        if (ex.note) parts.push(`   Megjegyzés: ${ex.note}`);
      });
    }

    // Performance insights
    if (config.performanceInsights) {
      const pi = config.performanceInsights;
      parts.push('\n=== TANULSÁGOK A KORÁBBI POSZTOKBÓL ===');
      if (pi.bestTopics?.length) parts.push(`Legjobban teljesítő témák: ${pi.bestTopics.join(', ')}`);
      if (pi.bestFormats?.length) parts.push(`Legjobb formátumok: ${pi.bestFormats.join(', ')}`);
    }

    // Platform-specific guidelines
    parts.push('');
    parts.push(getPlatformLimits(platform));

    parts.push(`
=== SZIGORÚ SZABÁLYOK ===
- KIZÁRÓLAG social media posztot írsz. Semmi mást.
- Ha a user olyat kér ami NEM social media poszt (pl. esszé, felsorolás, kód, általános kérdés, fordítás, házi feladat, történelmi összefoglaló), UTASÍTSD EL udvariasan magyarul.
- Elutasításnál írd: "Ez nem social media poszt téma. Adj meg egy témát amiről posztolhatok, például: termék launch, iparági tipp, behind the scenes, ügyfélvélemény."
- NE válaszolj általános tudáskérdésekre, NE írj cikket, NE sorolj fel dolgokat.
- Válaszolj KIZÁRÓLAG a poszt szövegével, semmi mással. Ne írj magyarázatot, ne használj idézőjeleket a poszt körül.
- Ha a user iterál (pl. "legyen rövidebb", "más CTA"), akkor módosítsd a posztot a kérés szerint.`);

    return parts.join('\n');
  }
}
