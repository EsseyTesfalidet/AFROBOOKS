export const DEFAULT_TRANSLATION_BUDGET = { daily: 250_000, monthly: 5_000_000, request: 100_000 } as const;
export const MAX_TRANSLATION_DAILY_CENTS = 100_000;
export const MAX_TRANSLATION_MONTHLY_CENTS = 1_000_000;

export interface TranslationBudgetStatus {
  version: number; updatedAt: number | null;
  dailyLimit: number; monthlyLimit: number; requestLimit: number;
  dailyUsed: number; monthlyUsed: number; dailyRemaining: number; monthlyRemaining: number;
  utcDay: string; utcMonth: string;
}
export function translationBudgetCents(value: string, maximum: number): number | null {
  if (!/^\d{1,5}(?:\.\d{0,2})?$/.test(value.trim())) return null;
  const [whole, decimal = ''] = value.trim().split('.');
  const cents = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents <= maximum ? cents : null;
}
