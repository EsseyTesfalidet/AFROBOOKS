export const TRANSLATION_LANGUAGES = [
  { code: 'ti', name: 'Tigrinya', nativeName: 'ትግርኛ', ethiopic: true },
  { code: 'am', name: 'Amharic', nativeName: 'አማርኛ', ethiopic: true },
  { code: 'sw', name: 'Swahili', nativeName: 'Kiswahili', ethiopic: false },
  { code: 'om', name: 'Oromo', nativeName: 'Afaan Oromoo', ethiopic: false },
  { code: 'so', name: 'Somali', nativeName: 'Soomaali', ethiopic: false },
  { code: 'fr', name: 'French', nativeName: 'Français', ethiopic: false },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', ethiopic: false },
  { code: 'en', name: 'English', nativeName: 'English', ethiopic: false },
] as const;
export type TranslationLanguage = typeof TRANSLATION_LANGUAGES[number]['code'];
export const translationLanguage = (code: string) => TRANSLATION_LANGUAGES.find(language => language.code === code);

export function translationTitleProblem(title: string, code: string): string | null {
  if (translationLanguage(code)?.ethiopic && /\p{Script=Cyrillic}/u.test(title)) return 'Check the translated title: it contains unexpected Cyrillic letters. Correct them before publishing.';
  return null;
}
