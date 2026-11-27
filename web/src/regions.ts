// Profile languages and countries offered by the editor (TMDB codes), with their names in the interface language.

export const LANGUAGES = ['it-IT', 'en-US', 'en-GB', 'es-ES', 'fr-FR', 'de-DE', 'pt-BR', 'pt-PT', 'nl-NL', 'pl-PL', 'ja-JP'];
export const REGIONS = ['IT', 'US', 'GB', 'ES', 'FR', 'DE', 'BR', 'PT', 'NL', 'PL', 'JP', 'CH', 'AT', 'BE', 'CA', 'AU', 'IE'];

export const displayName = (code: string, lang: string, type: 'language' | 'region') => {
  try {
    return new Intl.DisplayNames([lang], { type }).of(code) ?? code;
  } catch {
    return code;
  }
};

/** Language and country of this browser, as a starting point for a new profile. */
export function browserLocale(): { language: string; region: string } {
  const nav = navigator.language || 'en-US';
  const region = (nav.split('-')[1] ?? '').toUpperCase();
  const base = nav.split('-')[0]!.toLowerCase();
  const language = LANGUAGES.find((l) => l.toLowerCase() === nav.toLowerCase()) ?? LANGUAGES.find((l) => l.startsWith(`${base}-`)) ?? 'en-US';
  return { language, region: REGIONS.includes(region) ? region : language.split('-')[1]! };
}
