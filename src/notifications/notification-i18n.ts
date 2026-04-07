import en from './locales/en.json';
import hu from './locales/hu.json';

type TranslationMap = Record<string, string>;

const TRANSLATIONS: Record<string, TranslationMap> = { en, hu };

/**
 * Resolve a notification translation key with variable interpolation.
 *
 * @param key - e.g. "device_paired.title"
 * @param vars - e.g. { name: "Lobby" }
 * @param locale - e.g. "hu"
 * @returns The resolved string, or the key itself if not found
 */
export function resolveNotificationText(
  key: string,
  vars?: Record<string, string>,
  locale = 'en',
): string {
  const translations = TRANSLATIONS[locale] ?? TRANSLATIONS.en;
  let text = translations[key] ?? TRANSLATIONS.en[key] ?? key;

  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{{${k}}}`, v);
    }
  }

  return text;
}

export const SUPPORTED_LOCALES = Object.keys(TRANSLATIONS);
