import type { TranslationLanguage } from './languages';
import type { TranslationReport } from './review';
import type { TranslationModelId } from './models';

export interface TranslationProject {
  id: string; ownerUid: string; sourceId: string; sourceHash: string; language: TranslationLanguage;
  cursor: number; totalParts: number; chapterCount: number; version: number;
  title: string; editorCredit: string; price: number; reviewedChapters: number[];
  bookId: string | null; publishedVersion: number | null; updatedAt: number;
  coverArtPath?: string; coverPath?: string; coverModel?: string;
  priceResearch?: TranslationPriceResearch;
  budgetUsedUsd?: number;
  modelId?: TranslationModelId;
  leaseUntil?: number;
  assetLeaseUntil?: number;
  draftEpoch?: number;
}
export interface TranslationPriceResearch {
  checkedAt: number; suggestedPrice: number; explanation: string;
  method: 'market_comparison' | 'pricing_guide';
  comparables: { title: string; price: number; currency: 'USD'; url: string; source: string }[];
}
export interface SavedTranslationProject {
  projectId: string; sourceId: string; language: string; modelId: TranslationModelId; title: string;
  cursor: number; totalParts: number; version: number; draftEpoch: number;
  bookId: string | null; updatedAt: number; isRunning: boolean;
}
export interface TranslationChapterSummary { index: number; title: string; firstPart: number; lastPart: number }
export interface AdminTranslationWorkspace {
  project: TranslationProject | null; sourceHash: string; sourceWords: number;
  chapters: TranslationChapterSummary[]; totalParts: number; suggestedPrice: number;
  generationAvailable: boolean; reason: string; restrictedSource: boolean;
  modelId: TranslationModelId;
  draftEpoch: number;
  estimate: { textUpperUsd: number; sectionUpperUsd: number; coverReservationUsd: number };
  budget: { dailyRemaining: number; monthlyRemaining: number; dailyLimit: number; monthlyLimit: number };
}
export interface TranslationSample {
  modelId: TranslationModelId; part: number; title: string; sourceText: string; translatedText: string;
  createdAt: number; costUsd: number; warnings: string[];
}
export interface AdminTranslationChapter {
  index: number; title: string; sourceTitle: string; sourceText: string; text: string;
  ready: boolean; version: number; reviewed: boolean; report: TranslationReport;
}
