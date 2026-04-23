/**
 * Curated color-mood presets. We intentionally use human-readable English
 * descriptions rather than hex codes — DALL-E responds far better to
 * "warm terracotta and cream tones" than to `#C2725B`. The id lives in
 * the user-facing label; the description is what actually gets injected
 * into the DALL-E prompt.
 */
export interface PaletteMood {
  id: string;
  hungarianLabel: string;
  description: string;
}

export const PALETTE_MOODS: PaletteMood[] = [
  {
    id: 'warm_pastel',
    hungarianLabel: 'Meleg pasztell',
    description:
      'warm pastel color palette: soft peach, cream, blush, muted coral, gentle terracotta. Soft, inviting, friendly.',
  },
  {
    id: 'earthy',
    hungarianLabel: 'Földszínek',
    description:
      'earthy color palette: warm terracotta, olive green, sand beige, clay brown, muted ochre. Natural, grounded, organic.',
  },
  {
    id: 'cool_coastal',
    hungarianLabel: 'Hűvös / tengerparti',
    description:
      'cool coastal color palette: seafoam green, soft sky blue, sandy off-white, gentle aqua. Calm, breezy, fresh.',
  },
  {
    id: 'bold_contrast',
    hungarianLabel: 'Merész kontrasztos',
    description:
      'bold high-contrast color palette: saturated primary colors, strong blacks and whites. Punchy, graphic, confident.',
  },
  {
    id: 'monochrome',
    hungarianLabel: 'Monokróm',
    description:
      'monochrome color palette: a single dominant hue rendered in many tonal variations. Elegant, restrained, editorial.',
  },
  {
    id: 'neutral',
    hungarianLabel: 'Neutrális',
    description:
      'neutral color palette: warm grays, soft whites, beige, with at most a single subtle accent color. Clean, timeless, professional.',
  },
];

export function getPaletteMoodDescription(id: string | undefined | null): string | null {
  if (!id) return null;
  const mood = PALETTE_MOODS.find((m) => m.id === id);
  return mood?.description ?? null;
}
