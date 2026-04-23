import {
  containsPublicInterest,
  matchedPublicInterestKeywords,
  PUBLIC_INTEREST_KEYWORD_LIST,
} from '../../../src/posts/public-interest-detector';

describe('public-interest-detector', () => {
  describe('containsPublicInterest', () => {
    it('returns false for empty / null / undefined', () => {
      expect(containsPublicInterest('')).toBe(false);
      expect(containsPublicInterest(null)).toBe(false);
      expect(containsPublicInterest(undefined)).toBe(false);
    });

    it('returns false for generic marketing text', () => {
      expect(
        containsPublicInterest('Vedd meg az új kávénk, fantasztikus az illata.'),
      ).toBe(false);
    });

    it('detects politikai kulcsszót a szövegben', () => {
      expect(containsPublicInterest('Miért fontos a választás?')).toBe(true);
      expect(containsPublicInterest('A kormány új rendelete')).toBe(true);
      expect(containsPublicInterest('Nézd meg a parlamenti szavazás eredményét')).toBe(true);
    });

    it('detects közegészségügyi kulcsszót', () => {
      expect(containsPublicInterest('Az oltás fontos.')).toBe(true);
      expect(containsPublicInterest('A COVID-járvány után...')).toBe(true);
    });

    it('detects gazdasági közélet kulcsszót', () => {
      expect(containsPublicInterest('Az infláció miatt nehéz évünk volt.')).toBe(true);
      expect(containsPublicInterest('Az állami támogatás növekszik.')).toBe(true);
    });

    it('is case-insensitive', () => {
      expect(containsPublicInterest('A VÁLASZTÁS kérdése')).toBe(true);
      expect(containsPublicInterest('covid és oltás')).toBe(true);
    });

    it('matches inflected forms via substring', () => {
      // "választások" contains "választás"
      expect(containsPublicInterest('A választások után')).toBe(true);
      // "politikus" contains "politik"
      expect(containsPublicInterest('Ez egy politikus kérdés')).toBe(true);
    });
  });

  describe('matchedPublicInterestKeywords', () => {
    it('returns empty for non-matching text', () => {
      expect(matchedPublicInterestKeywords('kávé és csokoládé')).toEqual([]);
    });

    it('returns the single matched keyword', () => {
      expect(matchedPublicInterestKeywords('új oltás érkezett'))
        .toContain('oltás');
    });

    it('returns multiple matches when several keywords appear', () => {
      const matches = matchedPublicInterestKeywords(
        'A választás és az oltás egyszerre fontos kérdés',
      );
      expect(matches).toContain('választás');
      expect(matches).toContain('oltás');
    });

    it('returns empty for null / undefined', () => {
      expect(matchedPublicInterestKeywords(null)).toEqual([]);
      expect(matchedPublicInterestKeywords(undefined)).toEqual([]);
    });
  });

  describe('PUBLIC_INTEREST_KEYWORD_LIST', () => {
    it('exposes the keyword list for UI consumption', () => {
      expect(Array.isArray(PUBLIC_INTEREST_KEYWORD_LIST)).toBe(true);
      expect(PUBLIC_INTEREST_KEYWORD_LIST.length).toBeGreaterThan(10);
    });

    it('includes the expected major categories', () => {
      // Ensure the lists didn't accidentally get emptied.
      expect(PUBLIC_INTEREST_KEYWORD_LIST).toContain('választás');
      expect(PUBLIC_INTEREST_KEYWORD_LIST).toContain('oltás');
      expect(PUBLIC_INTEREST_KEYWORD_LIST).toContain('politika');
    });
  });
});
