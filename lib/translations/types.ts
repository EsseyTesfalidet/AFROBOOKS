import type { FreeTitle } from '@/lib/free/catalog';
import type { TranslationSegment, TranslationTerm, TranslationText, TranslationReport } from './review';

export interface AiTranslationReview {
  checkedSegmentIds: string[];
  issues: { segmentId: string; concern: string; suggestion: string; certainty: 'likely' | 'uncertain' }[];
  limitations: string;
}
export interface SavedAiReview { review: AiTranslationReview; cached: boolean; reviewedAt: number; model: string }
export interface TranslationDraft {
  sourceId: string; sourceHash: string; language: 'Tigrinya'; version: number;
  targets: TranslationText[]; glossary: TranslationTerm[]; updatedAt: number;
  report: TranslationReport; status: 'draft';
}
export interface TranslationWorkspace {
  title: FreeTitle; segments: TranslationSegment[]; sourceHash: string; draft: TranslationDraft | null;
  aiAvailable: boolean; aiReason: string;
}
