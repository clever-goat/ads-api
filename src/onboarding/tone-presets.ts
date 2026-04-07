import type { TonePreset } from './dto/setup.dto';

/**
 * Tone preset configs — these populate the BrandIdentity.config when the user
 * picks a preset during onboarding. They can refine it later.
 */
export const TONE_PRESET_CONFIGS: Record<TonePreset, Record<string, unknown>> = {
  professional: {
    toneProfile: { humor: 10, formality: 85, enthusiasm: 40 },
    vocabulary: { preferred: [], avoid: [] },
    emojiPolicy: { enabled: false, style: 'minimal' },
    hashtagPolicy: { enabled: true, maxPerPost: 3, preferred: [] },
    formatPreferences: { structure: 'listicle' },
  },
  friendly: {
    toneProfile: { humor: 50, formality: 30, enthusiasm: 75 },
    vocabulary: { preferred: [], avoid: [] },
    emojiPolicy: { enabled: true, style: 'moderate' },
    hashtagPolicy: { enabled: true, maxPerPost: 5, preferred: [] },
    formatPreferences: { structure: 'story' },
  },
  bold: {
    toneProfile: { humor: 30, formality: 20, enthusiasm: 90 },
    vocabulary: { preferred: [], avoid: [] },
    emojiPolicy: { enabled: true, style: 'heavy' },
    hashtagPolicy: { enabled: true, maxPerPost: 5, preferred: [] },
    formatPreferences: { structure: 'short' },
  },
  educational: {
    toneProfile: { humor: 20, formality: 60, enthusiasm: 50 },
    vocabulary: { preferred: [], avoid: [] },
    emojiPolicy: { enabled: false, style: 'minimal' },
    hashtagPolicy: { enabled: true, maxPerPost: 4, preferred: [] },
    formatPreferences: { structure: 'listicle' },
  },
  creative: {
    toneProfile: { humor: 60, formality: 15, enthusiasm: 85 },
    vocabulary: { preferred: [], avoid: [] },
    emojiPolicy: { enabled: true, style: 'moderate' },
    hashtagPolicy: { enabled: true, maxPerPost: 5, preferred: [] },
    formatPreferences: { structure: 'story' },
  },
};
