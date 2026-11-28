import { before, beforeEach, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc } from 'firebase/firestore';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { bookRevenuePricing } from '../lib/stripe/bookRevenue';
import { fulfillPayment } from '../lib/server/fulfillPayment';
import { reconcileBookRefunds } from '../lib/server/bookRefunds';
import { reviewPaymentRoyalties } from '../lib/server/authorPayments';
import { payAuthorOrder, reconcileAuthor } from '../functions/src/stripe/authorRoyalties';
import { royaltyFixture } from './royalty-fixture';
import type Stripe from 'stripe';

const projectId = 'demo-afrobooks-revenue';
assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^(localhost|127\.0\.0\.1):\d+$/);
const app = initializeApp({ projectId }, 'platform-revenue-tests'), db = getFirestore(app);
let rules: RulesTestEnvironment;
before(async () => { rules = await initializeTestEnvironment({ projectId, firestore: { rules: readFileSync('firestore.rules', 'utf8') } }); });
beforeEach(async () => { await rules.clearFirestore(); });
after(async () => { await rules.cleanup(); await deleteApp(app); });
async function seed(mixed = false) {
  const prices = mixed ? [199, 299] : [199], pricing = bookRevenuePricing(prices, mixed ? [true, false] : [true], 15);
  await db.doc('books/translation').set({ sellerId: 'admin', status: 'live', totalSales: 0 });
  await db.doc('sellers/admin').set({ totalEarnings: 0, pendingBalance: 0, totalSales: 0, stripeAccountId: 'acct_admin' });
  await db.doc('orders/translation-sale').set({ ...pricing.lines[0], sellerId: 'admin', buyerId: 'reader', bookId: 'translation', bookTitle: 'Tigrinya edition', revenueRecipient: 'platform', stripePaymentIntentId: 'pi_revenue', chargeRouting: 'separate', status: 'pending', bookCheckoutId: 'checkout' });
  await db.doc('bookPurchaseLocks/reader_translation').set({ checkoutId: 'checkout' });
  if (mixed) {
    await db.doc('books/author-book').set({ sellerId: 'author', status: 'live', totalSales: 0 });
    await db.doc('sellers/author').set({ totalEarnings: 0, pendingBalance: 0, totalSales: 0, stripeAccountId: 'acct_author' });
    await db.doc('orders/author-sale').set({ ...pricing.lines[1], sellerId: 'author', buyerId: 'reader', bookId: 'author-book', bookTitle: 'Author book', revenueRecipient: 'author', stripePaymentIntentId: 'pi_revenue', chargeRouting: 'separate', status: 'pending' });
  }
  return { pricing, payment: { id: 'pi_revenue', amount_received: pricing.total, currency: 'usd', metadata: { userId: 'reader' } } };
}
test('platform-only and mixed purchases grant durable access once without crediting platform sales to an author', async () => {
  for (const mixed of [false, true]) {
    await rules.clearFirestore(); const { pricing, payment } = await seed(mixed);
    assert.equal(await fulfillPayment(db, payment), true); assert.equal(await fulfillPayment(db, payment), false);
    assert.equal((await db.doc('library/reader_translation').get()).data()?.purchaseType, 'bought');
    assert.equal((await db.doc('books/translation').get()).data()?.totalSales, 1);
    assert.equal((await db.doc('sellers/admin').get()).data()?.pendingBalance, 0); assert.equal((await db.doc('sellers/admin').get()).data()?.totalEarnings, 0);
    assert.equal((await db.collection('payouts').get()).size, 0);
    const royalties = royaltyFixture(); assert.equal(await payAuthorOrder(db, 'translation-sale', royalties.gateway), 'skipped'); assert.equal(royalties.state.createCalls, 0);
    if (mixed) { assert.equal((await db.doc('sellers/author').get()).data()?.pendingBalance, pricing.lines[1].sellerEarnings); assert.equal((await db.doc('library/reader_author-book').get()).exists, true); }
    assert.equal((await db.doc('notifications/translation-sale_sale').get()).data()?.actionUrl, '/admin/revenue');
  }
});
test('platform refund removes access and purchase locks without an author payout hold or Stripe transfer', async () => {
  const { payment } = await seed(); await fulfillPayment(db, payment);
  const stripe = { paymentIntents: { retrieve: async () => ({ ...payment, status: 'succeeded' }) }, refunds: { list: async function* () { yield { status: 'succeeded', amount: payment.amount_received }; } } } as unknown as Stripe;
  await reconcileBookRefunds(db, stripe, payment.id); await reviewPaymentRoyalties(db, payment.id);
  assert.equal((await db.doc('library/reader_translation').get()).exists, false);
  assert.equal((await db.doc('bookPurchaseLocks/reader_translation').get()).exists, false);
  assert.equal((await db.doc('orders/translation-sale').get()).data()?.status, 'refunded');
  assert.equal((await db.doc('sellers/admin').get()).data()?.payoutHoldReason, undefined);
  assert.equal((await db.doc('payoutReviews/admin').get()).exists, false);
  const f = royaltyFixture(); assert.equal(await reconcileAuthor(db, 'admin', f.gateway), true); assert.equal(f.state.createCalls, 0);
});
test('malformed platform allocations cannot be fulfilled and ownership records cannot be forged with client SDKs', async () => {
  const { payment } = await seed(); await db.doc('orders/translation-sale').update({ sellerEarnings: 100 });
  await assert.rejects(fulfillPayment(db, payment), /Invalid platform revenue/); assert.equal((await db.doc('library/reader_translation').get()).exists, false);
  for (const [uid, role] of [['reader', 'buyer'], ['author', 'seller'], ['admin', 'admin']]) {
    await db.doc('users/' + uid).set({ uid, role, status: 'active' });
    const client = rules.authenticatedContext(uid).firestore();
    await assertFails(setDoc(doc(client, 'platformBookRevenue/translation'), { recipient: 'platform', ownerUid: uid }));
    await assertFails(getDoc(doc(client, 'platformBookRevenue/translation')));
    for (const path of ['adminTranslationProjects/private', 'adminTranslationProjects/private/chapters/0', 'adminTranslationProjects/private/parts/part-00000', 'adminTranslationProjects/private/samples/v2-part-0', 'translationUsage/day-fixture', 'translationSettings/budget', 'translationBudgetChanges/private', 'translationDraftDeletions/private']) {
      await assertFails(setDoc(doc(client, path), { ownerUid: uid, text: 'private draft' }));
      await assertFails(getDoc(doc(client, path)));
    }
  }
});
