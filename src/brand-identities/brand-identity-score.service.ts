import { Injectable } from '@nestjs/common';

interface ScoreBreakdown {
  basics: number;       // max 20
  audience: number;     // max 20
  tone: number;         // max 15
  content: number;      // max 15
  examples: number;     // max 20
  visual: number;       // max 10
}

/**
 * Calculates the Brand Identity Strength score based on how thoroughly
 * the user has filled in their config. Higher score = better AI output.
 */
@Injectable()
export class BrandIdentityScoreService {
  calculate(config: Record<string, unknown>, oneLiner?: string | null): {
    overallScore: number;
    breakdown: ScoreBreakdown;
    tips: string[];
  } {
    const breakdown: ScoreBreakdown = {
      basics: this.scoreBasics(config, oneLiner),
      audience: this.scoreAudience(config),
      tone: this.scoreTone(config),
      content: this.scoreContent(config),
      examples: this.scoreExamples(config),
      visual: this.scoreVisual(config),
    };

    const overallScore = Object.values(breakdown).reduce((sum, v) => sum + v, 0);
    const tips = this.generateTips(breakdown, config);

    return { overallScore, breakdown, tips };
  }

  private scoreBasics(config: Record<string, unknown>, oneLiner?: string | null): number {
    let score = 0;
    const ctx = config.brandContext as Record<string, unknown> | undefined;

    if (oneLiner && oneLiner.length > 5) score += 3;
    if (ctx?.description && String(ctx.description).length > 10) score += 5;
    if (Array.isArray(ctx?.products) && (ctx.products as unknown[]).length > 0) score += 4;
    if (ctx?.uvp && String(ctx.uvp).length > 10) score += 4;
    if (ctx?.painPoints && String(ctx.painPoints).length > 10) score += 4;

    return Math.min(score, 20);
  }

  private scoreAudience(config: Record<string, unknown>): number {
    let score = 0;
    const aud = config.audience as Record<string, unknown> | undefined;

    if (aud?.persona && String(aud.persona).length > 10) score += 8;
    if (aud?.demographics && Object.keys(aud.demographics as object).length > 0) score += 4;
    if (Array.isArray(aud?.interests) && (aud.interests as unknown[]).length > 0) score += 4;
    if (aud?.language && Object.keys(aud.language as object).length > 0) score += 4;

    return Math.min(score, 20);
  }

  private scoreTone(config: Record<string, unknown>): number {
    let score = 0;
    const tone = config.toneProfile as Record<string, unknown> | undefined;

    if (tone && Object.keys(tone).length >= 3) score += 8;
    if (config.emojiPolicy) score += 3;
    if (config.hashtagPolicy) score += 2;
    if (config.formatPreferences) score += 2;

    return Math.min(score, 15);
  }

  private scoreContent(config: Record<string, unknown>): number {
    let score = 0;

    const pillars = config.contentPillars as unknown[] | undefined;
    if (Array.isArray(pillars) && pillars.length > 0) score += 6;
    if (Array.isArray(pillars) && pillars.length >= 3) score += 2;

    const ctas = config.ctaLibrary as unknown[] | undefined;
    if (Array.isArray(ctas) && ctas.length > 0) score += 3;

    if (config.dosAndDonts) score += 2;

    const competitors = config.competitors as unknown[] | undefined;
    if (Array.isArray(competitors) && competitors.length > 0) score += 2;

    return Math.min(score, 15);
  }

  private scoreExamples(config: Record<string, unknown>): number {
    let score = 0;

    const examples = config.examplePosts as unknown[] | undefined;
    if (Array.isArray(examples)) {
      if (examples.length >= 1) score += 5;
      if (examples.length >= 3) score += 5;
      if (examples.length >= 5) score += 3;
    }

    const imported = config.importedContent as Record<string, unknown> | undefined;
    if (imported?.websiteUrl) score += 3;
    if (imported?.extractedData) score += 4;

    return Math.min(score, 20);
  }

  private scoreVisual(config: Record<string, unknown>): number {
    let score = 0;
    const vis = config.visualReferences as Record<string, unknown> | undefined;

    if (vis?.logo) score += 4;
    if (Array.isArray(vis?.colors) && (vis.colors as unknown[]).length > 0) score += 3;
    if (vis?.styleNotes && String(vis.styleNotes).length > 5) score += 3;

    return Math.min(score, 10);
  }

  private generateTips(breakdown: ScoreBreakdown, config: Record<string, unknown>): string[] {
    const tips: string[] = [];

    if (breakdown.basics < 15) {
      const ctx = config.brandContext as Record<string, unknown> | undefined;
      if (!ctx?.description) tips.push('Adj hozzá cégleírást a jobb AI eredményekért');
      if (!ctx?.products || (ctx.products as unknown[]).length === 0) tips.push('Add meg a termékeidet/szolgáltatásaidat');
      if (!ctx?.uvp) tips.push('Írd le miben különbözöl a konkurenciától');
    }

    if (breakdown.audience < 12) {
      tips.push('Írd le az ideális célközönséged — az AI személyre szabottabb tartalmat ír');
    }

    if (breakdown.examples < 10) {
      const examples = config.examplePosts as unknown[] | undefined;
      if (!examples || examples.length < 3) tips.push('Adj hozzá legalább 3 példa posztot');
      const imported = config.importedContent as Record<string, unknown> | undefined;
      if (!imported?.websiteUrl) tips.push('Importáld a weboldalad tartalmát az automatikus kitöltéshez');
    }

    if (breakdown.content < 8) {
      tips.push('Állíts be tartalom pilléreket (pl. "Iparági trendek", "How-to tippek")');
    }

    if (breakdown.visual < 5) {
      tips.push('Töltsd fel a logódat és állítsd be a márkaszíneket');
    }

    return tips.slice(0, 5); // Max 5 tip
  }
}
