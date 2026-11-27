import type { Firestore } from 'firebase-admin/firestore';
import { validateBookContent, BookContentError } from './bookContent';
import { requiresManualCopyrightReview } from '@/lib/utils/copyright';
import { countsTowardSellerVerificationBookLimit, requiresSellerIdVerificationForPublishing } from '@/lib/sellerVerification';
import { validatePublicationDetails } from '@/lib/utils/publication';
import { minimumPublicationPrice } from '@/lib/utils/fees';
import { platformTranslationRevenue } from '@/lib/stripe/bookRevenue';

export async function publishBook(db: Firestore, bookId: string, sellerId: string, administrator = false) {
  return db.runTransaction(async (tx) => {
    const ref = db.collection('books').doc(bookId);
    const [snapshot, chapters, settings, seller, sellerBooks, deletion, pdf, revenue] = await Promise.all([
      tx.get(ref), tx.get(ref.collection('chapters')),
      tx.get(db.doc('platformSettings/global')), tx.get(db.doc(`sellers/${sellerId}`)),
      tx.get(db.collection('books').where('sellerId', '==', sellerId)),
      tx.get(db.collection('bookDeletions').doc(bookId)),
      tx.get(db.doc(`publicationFiles/${bookId}`)),
      tx.get(db.doc(`platformBookRevenue/${bookId}`)),
    ]);
    const book = snapshot.data();
    if (!book || deletion.exists || book.sellerId !== sellerId) throw new BookContentError('Book not found in your listings.');
    if (book.status !== 'draft') throw new BookContentError('Only a draft can be submitted for publication.');
    if (book.isPreorder) throw new BookContentError('New preorders are unavailable. Publish the completed book or save a draft.');
    if (book.inSubscription) throw new BookContentError('New subscription listings are unavailable. Choose individual sales.');
    try { validatePublicationDetails(book); }
    catch (error) { throw new BookContentError(error instanceof Error ? error.message : 'Check the publication details.'); }
    validateBookContent(book, chapters.docs, pdf.data());
    if (!Number.isSafeInteger(book.price) || book.price < minimumPublicationPrice(book.publicationType) || book.price > 99999999) throw new BookContentError(`Set a valid price of at least $${(minimumPublicationPrice(book.publicationType) / 100).toFixed(2)}.`);
    if (!book.title?.trim() || !book.authorName?.trim() || !book.genre?.trim() || book.copyrightAttestationAccepted !== true) {
      throw new BookContentError('Complete the book details and publishing rights confirmation.');
    }
    const manualReview = requiresManualCopyrightReview(book.copyrightBasis);
    if (manualReview && !book.copyrightDetails?.trim()) throw new BookContentError('Add the copyright or licensing details.');
    const publishedCount = sellerBooks.docs.filter((item) => item.id !== bookId && countsTowardSellerVerificationBookLimit(item.data() as Parameters<typeof countsTowardSellerVerificationBookLimit>[0])).length;
    const platformOwned = !!platformTranslationRevenue(revenue.data(), sellerId);
    if (!(administrator && platformOwned) && requiresSellerIdVerificationForPublishing(publishedCount, seller.data()?.verificationStatus?.idVerified === true)) {
      throw new BookContentError('Complete ID verification before publishing another book.');
    }
    const status = settings.data()?.autoApproveBooks === true && !manualReview ? 'live' : 'in_review';
    tx.update(ref, {
      status, publishedAt: new Date(), updatedAt: new Date(),
      ...(book.contentFormat === 'pdf' ? { pdfPageCount: pdf.data()!.pageCount } : {}),
      copyrightReviewStatus: status === 'live' ? 'approved' : 'pending',
    });
    return status;
  });
}
