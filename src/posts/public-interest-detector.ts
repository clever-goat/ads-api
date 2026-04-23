/**
 * Public interest topic detector for AI Act Art. 50(4) compliance.
 *
 * When a user's prompt / topic matches one of these keywords we warn them
 * that AI-generated content on public-interest matters needs a disclosure
 * in the published text. The detector is deliberately broad and false-
 * positive friendly — it's better to show the occasional unnecessary
 * dialog than to let a political post slip through un-disclosed.
 *
 * Keyword list is curated for the Hungarian market. Add a new entry when
 * a real false negative shows up in support tickets.
 */

const PUBLIC_INTEREST_KEYWORDS = [
  // --- Politika, választás ---
  'választás',
  'népszavazás',
  'szavazat',
  'kormány',
  'ellenzék',
  'párt',
  'képviselő',
  'miniszterelnök',
  'államelnök',
  'parlament',
  'országgyűlés',
  'önkormányzat',
  'politika',
  'politikus',
  'kampányfinanszírozás',

  // --- Közegészség, járvány, vakcina ---
  'oltás',
  'vakcina',
  'védőoltás',
  'járvány',
  'pandémia',
  'COVID',
  'koronavírus',
  'egészségügyi ellátás',
  'közegészségügy',

  // --- Migráció, biztonság ---
  'migráns',
  'menekült',
  'bevándorlás',
  'határőrség',
  'terror',
  'terrorizmus',

  // --- Gazdaság közélet ---
  'infláció',
  'jegybanki',
  'árstop',
  'állami támogatás',
  'szociális juttatás',
  'nyugdíj',

  // --- Kisebbségek, érzékeny társadalmi témák ---
  'LMBTQ',
  'szexuális orientáció',
  'roma közösség',
  'cigány',
  'faji',
  'etnikai',
  'vallási',
];

/**
 * Returns true if the text contains any public-interest keyword. Case-
 * insensitive substring match — "választások" matches "választás", which
 * is the intent.
 */
export function containsPublicInterest(text: string | null | undefined): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  return PUBLIC_INTEREST_KEYWORDS.some((k) => lower.includes(k.toLowerCase()));
}

/**
 * Returns every matched keyword from the text. Used by the UI to show
 * which term triggered the warning ("This looks like a post about
 * 'választás' — please disclose the AI origin.").
 */
export function matchedPublicInterestKeywords(
  text: string | null | undefined,
): string[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  return PUBLIC_INTEREST_KEYWORDS.filter((k) => lower.includes(k.toLowerCase()));
}

/** Export the raw list so the frontend can display it in the help page. */
export const PUBLIC_INTEREST_KEYWORD_LIST = PUBLIC_INTEREST_KEYWORDS;
