import {
  PALETTE_MOODS,
  getPaletteMoodDescription,
} from '../../../src/media-assets/palette-moods';

describe('palette-moods', () => {
  describe('PALETTE_MOODS', () => {
    it('exposes the 6 curated moods', () => {
      expect(PALETTE_MOODS).toHaveLength(6);
      expect(PALETTE_MOODS.map((m) => m.id).sort()).toEqual([
        'bold_contrast',
        'cool_coastal',
        'earthy',
        'monochrome',
        'neutral',
        'warm_pastel',
      ]);
    });

    it('every mood has a non-empty description (used inside DALL-E prompts)', () => {
      for (const mood of PALETTE_MOODS) {
        expect(mood.description.length).toBeGreaterThan(20);
        expect(mood.hungarianLabel).toBeTruthy();
      }
    });
  });

  describe('getPaletteMoodDescription', () => {
    it('returns the description for a known mood id', () => {
      const desc = getPaletteMoodDescription('earthy');
      expect(desc).toMatch(/terracotta|olive|sand|clay/i);
    });

    it('returns null for an unknown id (not the caller\'s job to throw)', () => {
      expect(getPaletteMoodDescription('neon_cyberpunk')).toBeNull();
    });

    it.each([null, undefined, ''])('returns null for falsy input: %p', (input) => {
      expect(getPaletteMoodDescription(input)).toBeNull();
    });
  });
});
