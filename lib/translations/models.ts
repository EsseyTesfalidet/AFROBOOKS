// Explicit allowlist. Never accept a client URL, API key or arbitrary model name.
export const TRANSLATION_MODELS = [
  { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', tier: 'Balanced', description: 'Recommended starting point for a sample comparison.' },
  { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview', tier: 'Higher cost · Preview', description: 'Compare its wording with Flash before using it for a book. Preview availability can change.' },
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', tier: 'Economy', description: 'Lowest cost. Check Tigrinya carefully; the first sample contained language errors.' },
] as const;
export type TranslationModelId = typeof TRANSLATION_MODELS[number]['id'];
export const LEGACY_TRANSLATION_MODEL: TranslationModelId = 'gemini-3.5-flash-lite';
export const DEFAULT_TRANSLATION_MODEL: TranslationModelId = 'gemini-3.8-flash';
export const translationModel = (id: string) => TRANSLATION_MODELS.find(model => model.id === id);
export const TRANSLATION_PRICING_SOURCE = 'https://aistudio.google.com/docs/pricing';
export const TRANSLATION_PRICING_CHECKED = '2026-11-27';
// USD/million tokens is numerically equal to microdollars/token. Thinking tokens
// use the output rate. Flash's announced January 2027 change is applied by date.
export function translationModelRates(id: TranslationModelId, now = Date.now()) {
  if (id === 'gemini-3.1-pro-preview') return { input: 2, output: 12 };
  if (id === 'gemini-3.8-flash') return now < Date.parse('2027-01-01T00:00:00Z') ? { input: .75, output: 3.75 } : { input: 1.5, output: 7.5 };
  return { input: .3, output: 2.5 };
}
