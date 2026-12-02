import en from './en.json';
import es from './es.json';
import ca from './ca.json';

/**
 * Translations. All visible text goes through t('key'); English is the reference. Every
 * language must have every key (the type below fails the build otherwise).
 */
export type Language = 'en' | 'es' | 'ca';
export const LANGUAGES: Language[] = ['en', 'es', 'ca'];
export type TranslationKey = keyof typeof en;

const tables: Record<Language, Record<TranslationKey, string>> = { en, es, ca };

let current: Language = 'en';

export function setLanguage(lang: Language): void {
  current = lang;
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

export function getLanguage(): Language {
  return current;
}

export const isLanguage = (v: unknown): v is Language => v === 'en' || v === 'es' || v === 'ca';

/** Text in a given language (used by system/, which serves windows in any language). */
export function translate(lang: Language, key: TranslationKey, vars?: Record<string, string | number>): string {
  const text = tables[lang][key] ?? en[key] ?? key;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`));
}

export function t(key: TranslationKey, vars?: Record<string, string | number>): string {
  return translate(current, key, vars);
}

/**
 * Text with a count: uses `<key>.one` when the count is 1 and that key exists, else `<key>`
 * ("1 item" / "3 items"). English, Spanish and Catalan all treat only 1 as singular.
 */
export function tn(key: TranslationKey, count: number, vars?: Record<string, string | number>): string {
  const one = `${key}.one`;
  return t(count === 1 && one in en ? (one as TranslationKey) : key, { count, ...vars });
}
