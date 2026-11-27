const { test } = require('node:test'), assert = require('node:assert/strict');
const { build } = require('esbuild'), vm = require('node:vm'), path = require('node:path'), { createRequire } = require('node:module');
const { NextRequest } = require('next/server');
test('checkout keeps platform translation funds and rejects client ownership claims without disturbing author routing', async () => {
  const books = new Map(), policies = new Map(), sellers = new Map(); let captured = null; const accounts = [];
  const db = { doc(key) { return { id: key.split('/').at(-1), get: async () => ({ data: () => key === 'platformSettings/global' ? { directSaleFee: 15, automatedPayoutsEnabled: true } : key.startsWith('platformBookRevenue/') ? policies.get(key.split('/')[1]) : key.startsWith('sellers/') ? sellers.get(key.split('/')[1]) : undefined }) }; }, collection(name) { return { doc(id) { const ref = { collection: () => ({ get: async () => ({ docs: [] }) }) }; return { id, ref, get: async () => ({ exists: books.has(id), id, ref, data: () => books.get(id) }) }; } }; } };
  const fixture = { db, stripe: { accounts: { retrieve: async id => { accounts.push(id || 'platform'); return { id: id || 'acct_platform', country: 'US', charges_enabled: true }; } } }, create: async (drafts, params) => { captured = { drafts, params }; return { payment: { id: 'pi_fixture', amount: params.amount, client_secret: 'fixture', status: 'requires_payment_method' }, orderIds: drafts.map((_, i) => 'order_' + i) }; } };
  const stubs = {
    '@/lib/firebase/admin': 'export const getAdminDb=async()=>globalThis.fixture.db;',
    '@/lib/stripe/server': "export {calculateFees} from '@/lib/utils/fees';export const getStripeServer=()=>globalThis.fixture.stripe;",
    '@/lib/stripe/config': 'export const paymentConfiguration=()=>({checkoutReady:true});',
    '@/lib/server/auth': "export const requireRequestUser=async req=>{if(!req.headers.get('authorization'))throw Error('Unauthorized');return {uid:'reader',email:'reader@example.test',role:'buyer'}};",
    '@/lib/server/legalAgreement': 'export const agreementRequiredResponse=()=>null;',
    '@/lib/server/bookContent': 'export class BookContentError extends Error{};export const validateBookContent=()=>{};',
    '@/lib/server/authorPayments': "export const syncAuthorAccount=async()=>({stripeAccountStatus:'active'});",
    '@/lib/server/reconcileAuthorSettlement': 'export const reconcileAuthorSettlement=async()=>({settled:false});',
    '@/lib/server/bookPurchases': 'export class BookPurchaseError extends Error{};export const createBookPurchase=async(db,gateway,uid,drafts,params)=>globalThis.fixture.create(drafts,params);',
    '@/lib/server/bookGifts': 'export class GiftError extends Error{};export const prepareBookGift=()=>{},attachGiftPayment=()=>{};',
    '@/lib/server/giftEmail': 'export const giftEmailConfiguration=()=>true;',
  };
  const bundle = await build({ bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', stdin: { resolveDir: process.cwd(), loader: 'ts', contents: "export {POST} from './app/api/stripe/create-payment-intent/route';" }, plugins: [{ name: 'fixtures', setup(builder) {
    builder.onResolve({ filter: /^@\// }, args => stubs[args.path] ? { path: args.path, namespace: 'fixture' } : undefined);
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: stubs[path], loader: 'ts', resolveDir: process.cwd() }));
  } }] });
  const loaded = { exports: {} }; vm.runInNewContext(bundle.outputFiles[0].text, { module: loaded, exports: loaded.exports, require: createRequire(path.resolve('package.json')), fixture, process: { env: { STRIPE_DESTINATION_CHARGES_ENABLED: 'true' } }, console: { error() {} }, Buffer, URL });
  const call = (ids, extra = {}) => loaded.exports.POST(new NextRequest('https://afrobs.com/api/stripe/create-payment-intent', { method: 'POST', headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' }, body: JSON.stringify({ items: ids.map(bookId => ({ bookId })), ...extra }) }));
  books.set('platform', { sellerId: 'admin', title: 'Platform translation', sellerName: 'AfroNarra', authorName: 'Original creator', language: 'Tigrinya', price: 199, status: 'live' });
  policies.set('platform', { version: 1, recipient: 'platform', kind: 'translation', ownerUid: 'admin', sourceId: 'anansi-and-wisdom', sourceHash: 'a'.repeat(64), draftVersion: 1 });
  sellers.set('admin', { stripeAccountId: 'acct_admin', payoutHoldReason: 'payment_review' });
  assert.equal((await call(['platform'])).status, 200); assert.equal(captured.params.transfer_data, undefined); assert.equal(captured.params.application_fee_amount, undefined);
  assert.equal(captured.drafts[0].revenueRecipient, 'platform'); assert.equal(captured.drafts[0].sellerEarnings, 0); assert.equal(captured.drafts[0].platformFee, 163); assert.ok(accounts.every(id => id === 'platform'));
  books.set('author', { sellerId: 'author', title: 'An author Tigrinya book', sellerName: 'Author', authorName: 'Author', language: 'Tigrinya', price: 299, status: 'live', revenueRecipient: 'platform' });
  sellers.set('author', { stripeAccountId: 'acct_author' });
  assert.equal((await call(['author'], { revenueRecipient: 'platform' })).status, 200); assert.equal(captured.drafts[0].revenueRecipient, 'author'); assert.equal(captured.params.transfer_data.destination, 'acct_author');
  const ordinaryAuthorEarnings = captured.drafts[0].sellerEarnings; assert.ok(ordinaryAuthorEarnings > 0);
  assert.equal((await call(['platform', 'author'])).status, 200); assert.equal(captured.params.transfer_data, undefined); assert.equal(captured.drafts[0].sellerEarnings, 0); assert.ok(captured.drafts[1].sellerEarnings > 0);
  assert.equal(captured.drafts.reduce((sum, order) => sum + order.finalPrice, 0), captured.params.amount);
  assert.equal(captured.drafts.reduce((sum, order) => sum + order.platformFee + order.sellerEarnings + order.stripeFee, 0), captured.params.amount);
  sellers.delete('author'); captured = null; assert.equal((await call(['author'], { revenueRecipient: 'platform' })).status, 409); assert.equal(captured, null);
  policies.set('platform', { ...policies.get('platform'), ownerUid: 'wrong-owner' }); assert.equal((await call(['platform'])).status, 500); assert.equal(captured, null);
  policies.set('platform', { ...policies.get('platform'), ownerUid: 'admin' });
  fixture.stripe.accounts.retrieve = async () => ({ id: 'acct_platform', country: 'US', charges_enabled: false });
  assert.equal((await call(['platform'])).status, 503); assert.equal(captured, null, 'a disabled platform cannot create a payment');
});
