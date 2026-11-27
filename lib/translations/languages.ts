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
