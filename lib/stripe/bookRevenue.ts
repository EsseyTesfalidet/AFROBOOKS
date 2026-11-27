import { TRANSLATION_TITLES } from '@/lib/translations/pilot';
import { calculateCartPricing } from '@/lib/utils/fees';

export interface PlatformTranslationRevenue {
  version: 1; recipient: 'platform'; kind: 'translation'; ownerUid: string;
  sourceId: string; sourceHash: string; draftVersion: number;
}

// Call only with a server-owned platformBookRevenue record. Public book fields,
// language, titles and checkout input can never establish payment ownership.
export function platformTranslationRevenue(record: unknown, ownerUid: string): PlatformTranslationRevenue | null {
  if (record === undefined || record === null) return null;
  const value = record as PlatformTranslationRevenue;
  if (value.version !== 1 || value.recipient !== 'platform' || value.kind !== 'translation' || value.ownerUid !== ownerUid ||
      !TRANSLATION_TITLES.some(title => title.id === value.sourceId) || !/^[a-f0-9]{64}$/.test(value.sourceHash) ||
      !Number.isSafeInteger(value.draftVersion) || value.draftVersion < 1) throw new Error('Invalid platform translation revenue record');
  return value;
}

export function bookRevenuePricing(prices: number[], platformLines: boolean[], commission: number) {
  if (prices.length !== platformLines.length) throw new Error('Revenue allocation does not match cart');
  const pricing = calculateCartPricing(prices, commission);
  const lines = pricing.lines.map((line, index) => platformLines[index]
    ? { ...line, platformFee: line.finalPrice - line.stripeFee, sellerEarnings: 0 } : line);
  return { ...pricing, lines, platformFee: lines.reduce((sum, line) => sum + line.platformFee, 0), sellerEarnings: lines.reduce((sum, line) => sum + line.sellerEarnings, 0) };
}
