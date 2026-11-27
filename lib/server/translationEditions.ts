import 'server-only';
import { createHash } from 'node:crypto';
import { getAdminDb } from '@/lib/firebase/admin';
import { reviewTranslation } from '@/lib/translations/review';
import { platformTranslationRevenue } from '@/lib/stripe/bookRevenue';
import type { translationEditionInput } from '@/lib/translations/validation';
import type { z } from 'zod';
import type { AuthenticatedRequestUser } from './auth';
import { translationSource, translationAccount } from './translationStudio';
import { WatchError } from './watchErrors';
import type { TranslationDraft } from '@/lib/translations/types';

const escapeText = (text: string) => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

export async function editionRevenue(actor: AuthenticatedRequestUser, id: string) {
  if (actor.role !== 'admin' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new WatchError(403, 'Administrator access is required.');
  const db = await getAdminDb(), [book, policy] = await Promise.all([db.doc(`books/${id}`).get(), db.doc(`platformBookRevenue/${id}`).get()]);
  if (!book.exists || book.data()?.sellerId !== actor.uid) throw new WatchError(404, 'This edition is not in your listings.');
  return { recipient: platformTranslationRevenue(policy.data(), actor.uid) ? 'platform' : 'author' };
}

export async function createTranslationEdition(actor: AuthenticatedRequestUser, input: z.infer<typeof translationEditionInput>) {
  if (actor.role !== 'admin') throw new WatchError(403, 'Only an administrator can create a platform-owned translation edition.');
  translationAccount(actor, input.expectedUid);
  const source = await translationSource(input.sourceId);
  const db = await getAdminDb();
  // One edition per administrator/source. Retries cannot create duplicate sale
  // listings, overwrite a published edition, or resurrect a deleted book.
  const id = 'translation_' + createHash('sha256').update(actor.uid + ':' + input.sourceId).digest('hex').slice(0, 40);
  const bookRef = db.doc(`books/${id}`), policyRef = db.doc(`platformBookRevenue/${id}`);
  return db.runTransaction(async tx => {
    const [saved, book, policy, deletion] = await Promise.all([
      tx.get(db.doc(`translationDrafts/${actor.uid}/drafts/${input.sourceId}`)), tx.get(bookRef), tx.get(policyRef), tx.get(db.doc(`bookDeletions/${id}`)),
    ]);
    const draft = saved.data() as TranslationDraft | undefined;
    if (!draft || draft.version !== input.expectedVersion || draft.sourceHash !== source.sourceHash) throw new WatchError(409, 'Save and reload the current translation before creating an edition.');
    if (deletion.exists) throw new WatchError(409, 'This edition was deleted. Contact support before creating a replacement.');
    if (book.exists) {
      if (!platformTranslationRevenue(policy.data(), actor.uid) || book.data()?.sellerId !== actor.uid) throw new WatchError(409, 'The edition ownership needs review.');
      return { bookId: id, created: false };
    }
    if (policy.exists) throw new WatchError(409, 'The existing edition needs review before another can be created.');
    if (reviewTranslation(source.segments, draft.targets, draft.glossary).blockers) throw new WatchError(422, 'Complete the missing or damaged translation paragraphs first.');
    const now = new Date();
    const credit = `${source.title.attribution}\nSource: ${source.title.sourceUrl}\nLicense: ${source.title.license} (${source.title.licenseUrl}).\nTigrinya translation by ${input.translatorName}. Adapted from the English original. Published by AfroNarra. Original source-license permissions remain applicable.`;
    const chapters = source.segments.map((segment, index) => {
      const text = draft.targets.find(target => target.id === segment.id)!.text;
      return { chapterNumber: index + 1, title: `ክፋል ${index + 1}`, content: `<p>${escapeText(text).replace(/\n/g, '<br>')}</p>` + (index === source.segments.length - 1 ? `<p>${escapeText(credit).replace(/\n/g, '<br>')}</p>` : ''),
        wordCount: text.trim().split(/[\s፡]+/u).length, isPreview: index === 0, isLocked: index !== 0, bookId: id, createdAt: now, updatedAt: now };
    });
    const wordCount = chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0);
    tx.create(bookRef, {
      sellerId: actor.uid, sellerName: 'AfroNarra', sellerHandle: 'afronarra', sellerVerified: true,
      title: input.title, authorName: source.title.author, publicationType: 'short_story', contentFormat: 'text',
      description: `A Tigrinya translation of “${source.title.title}”. Translation: ${input.translatorName}.\n\n${credit}`,
      coverUrl: source.title.cover, coverBgColor: '#211c12', coverAccentColor: '#c5a56a', genre: 'Fiction', language: 'Tigrinya', targetAgeGroup: 'children',
      isbn: null, price: 25, status: 'draft', isFeatured: false, inSubscription: false, subscriptionTiers: [], subscriptionOptInType: 'sell_only', subscriptionEligibleFrom: null,
      previewPercentage: 10, totalSales: 0, totalBorrows: 0, averageRating: 0, reviewCount: 0, publishedAt: null, createdAt: now, updatedAt: now,
      flagReason: null, flagCount: 0, readTime: `${Math.max(1, Math.ceil(wordCount / 200))} min`, wordCount, chapterCount: chapters.length, tags: ['tigrinya', 'translation', 'african-stories'],
      copyrightBasis: 'licensed', copyrightDetails: credit, copyrightAttestationAccepted: true, copyrightReviewStatus: 'not_needed',
    });
    chapters.forEach((chapter, index) => tx.create(bookRef.collection('chapters').doc(`section-${index + 1}`), chapter));
    tx.create(policyRef, { version: 1, recipient: 'platform', kind: 'translation', ownerUid: actor.uid, sourceId: input.sourceId,
      sourceHash: source.sourceHash, draftVersion: draft.version, translatorName: input.translatorName,
      humanReviewConfirmedBy: actor.uid, humanReviewConfirmedAt: now, createdAt: now });
    return { bookId: id, created: true };
  });
}
