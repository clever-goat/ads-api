/**
 * Platform configuration — single source of truth for platform technical limits.
 * Used by: prompt builder (AI generation), API responses (frontend character counters).
 *
 * NOTE: Tone, emoji, hashtag, style etc. come from Brand Identity, NOT from here.
 */

export interface PlatformConfig {
  /** Display name */
  name: string;
  /** Hard character limit for the platform */
  charLimit: number;
  /** Recommended character range for optimal engagement */
  optimalRange: { min: number; max: number };
}

export const PLATFORM_CONFIGS: Record<string, PlatformConfig> = {
  linkedin: { name: 'LinkedIn', charLimit: 3000, optimalRange: { min: 800, max: 1500 } },
  facebook: { name: 'Facebook', charLimit: 63206, optimalRange: { min: 400, max: 800 } },
  instagram: { name: 'Instagram', charLimit: 2200, optimalRange: { min: 300, max: 500 } },
  x: { name: 'X (Twitter)', charLimit: 280, optimalRange: { min: 100, max: 280 } },
};

/** Extract just char limits for API responses */
export function getPlatformCharLimits(): Record<string, number> {
  const limits: Record<string, number> = {};
  for (const [key, config] of Object.entries(PLATFORM_CONFIGS)) {
    limits[key] = config.charLimit;
  }
  return limits;
}
