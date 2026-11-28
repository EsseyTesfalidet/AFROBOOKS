const { test } = require('node:test'), assert = require('node:assert/strict');
const { build } = require('esbuild'), vm = require('node:vm'), path = require('node:path'), { createRequire } = require('node:module');
const { NextRequest } = require('next/server');

test('private drafts enforce roles, ownership and version locks; Gemini is gated, cached and budgeted', async () => {
  const states = new Map(); let reads = 0, requests = 0, slow = null, responseMode = 'ok';
  const db = {
    doc(key) { return { key, collection: name => db.collection(key + '/' + name), get: async () => ({ exists: states.has(key), data: () => states.get(key) }), set: async value => states.set(key, value) }; },
    collection(prefix) { return { doc: id => db.doc(prefix + '/' + id) }; },
    async runTransaction(fn) {
      const writes = [];
      const result = await fn({ get: ref => ref.get(), set: (ref, value) => writes.push([ref.key, value]), create: (ref, value) => { assert.equal(states.has(ref.key), false); writes.push([ref.key, value]); } });
      for (const [key, value] of writes) states.set(key, value);
      return result;
    },
  };
  for (const [uid, role] of [['alice', 'admin'], ['bob', 'admin'], ['reader', 'buyer']]) states.set('users/' + uid, { role, status: 'active' });
  const fixture = {
    getAdminDb: async () => db,
    getAdminAuth: async () => ({ verifyIdToken: async token => { if (!['alice', 'bob', 'reader'].includes(token)) throw Error('invalid'); return { uid: token }; } }),
    getAdminBucket: async () => ({ file() { return { download: async () => { reads++; return [Buffer.from(JSON.stringify({ chapters: [{ id: 'page1', title: 'Page 1', content: '<p>Anansi has 2 pots &amp; a spoon.</p><p>He walks home.</p>' }], tracks: [] }))]; } }; } }),
  };
  const env = {};
  const bundle = await build({ bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', stdin: { resolveDir: process.cwd(), loader: 'ts', contents: "export {GET,POST} from './app/api/translations/route';export {parseGeminiReview,geminiRequest,geminiReservation} from './lib/server/translationGemini';" }, plugins: [{ name: 'boundaries', setup(builder) {
    builder.onResolve({ filter: /^@\/lib\/firebase\/admin$/ }, () => ({ path: 'admin', namespace: 'fixture' }));
    builder.onResolve({ filter: /^@\/lib\/server\/watch$/ }, () => ({ path: 'limit', namespace: 'fixture' }));
    builder.onResolve({ filter: /^server-only$/ }, () => ({ path: 'server', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ loader: 'js', contents: path === 'admin' ? 'export const getAdminDb=()=>globalThis.fixture.getAdminDb();export const getAdminBucket=()=>globalThis.fixture.getAdminBucket();export const getAdminAuth=()=>globalThis.fixture.getAdminAuth();' : path === 'limit' ? 'export const watchRateLimit=async()=>{};' : 'export {};' }));
  } }] });
  const fetch = async (url, options) => {
    requests++; assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com'); assert.ok(!url.includes('secret'));
    assert.equal(options.headers['x-goog-api-key'], 'fixture-secret');
    const body = JSON.parse(options.body); assert.equal(body.tools, undefined); assert.equal(body.generationConfig.maxOutputTokens, 4096);
    if (slow) await slow;
    if (responseMode === 'failure') throw Error('network');
    const paragraphs = JSON.parse(body.contents[0].parts[0].text).paragraphs;
    const review = { checkedSegmentIds: paragraphs.map(item => item.id), issues: [], limitations: 'Tigrinya idiom requires fluent human review.' };
    return new Response(JSON.stringify({ candidates: [{ finishReason: responseMode === 'truncated' ? 'MAX_TOKENS' : 'STOP', content: { parts: [{ text: JSON.stringify(review) }] } }] }));
  };
  const loaded = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, { module: loaded, exports: loaded.exports, require: createRequire(path.join(process.cwd(), 'package.json')), fixture, process: { env }, fetch, console, Buffer, URL, AbortSignal, setTimeout, clearTimeout });
  const { GET, POST, parseGeminiReview } = loaded.exports;
  const get = (uid, id = 'anansi-and-wisdom') => GET(new NextRequest('https://afrobs.com/api/translations?id=' + id, { headers: uid ? { authorization: 'Bearer ' + uid } : {} }));
  const post = (uid, body, action = '', origin = 'https://afrobs.com') => POST(new NextRequest('https://afrobs.com/api/translations' + action, { method: 'POST', headers: { authorization: 'Bearer ' + uid, origin, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  assert.equal((await get()).status, 401); assert.equal((await get('reader')).status, 403); assert.equal(reads, 0);
  assert.equal((await get('alice', '../paid-book')).status, 404); assert.equal(reads, 0);
  const original = await get('alice'), workspace = await original.json(); assert.match(original.headers.get('cache-control'), /no-store/);
  assert.equal(workspace.segments.length, 2); assert.match(workspace.segments[0].text, /pots & a spoon/); assert.equal(workspace.aiAvailable, false);
  const input = { sourceId: workspace.title.id, sourceHash: workspace.sourceHash, expectedUid: 'alice', expectedVersion: 0, glossary: [], targets: workspace.segments.map(item => ({ id: item.id, text: item.id.endsWith('p1') ? 'ዓናንሲ 2 ድስቲ ኣለዎ።' : 'ንሱ ናብ ገዝኡ ይኸይድ።' })) };
  assert.equal((await post('bob', input)).status, 409);
  assert.equal((await post('alice', input, '', 'https://evil.example')).status, 403);
  assert.equal((await post('alice', { ...input, targets: [{ id: 'unknown', text: 'x' }] })).status, 400);
  assert.equal((await post('alice', { ...input, sourceHash: 'a'.repeat(64) })).status, 409);
  assert.equal((await post('alice', { ...input, targets: [...input.targets, input.targets[0]] })).status, 400);
  assert.equal((await post('alice', { ...input, targets: [{ id: input.targets[0].id, text: 'a'.repeat(240_001) }] })).status, 413);
  const saved = await post('alice', input); assert.equal(saved.status, 200); const draft = (await saved.json()).draft; assert.equal(draft.version, 1); assert.equal(draft.status, 'draft');
  assert.equal((await post('alice', input)).status, 409);
  assert.equal((await (await get('bob')).json()).draft, null);
  const reviewBody = { sourceId: input.sourceId, expectedUid: 'alice', expectedVersion: 1, consent: true };
  assert.equal((await post('alice', reviewBody, '?action=review')).status, 403); assert.equal(requests, 0);
  env.TRANSLATION_AI_ENABLED = 'true'; env.TRANSLATION_GEMINI_API_KEY = 'fixture-secret';
  assert.equal((await post('alice', reviewBody, '?action=review')).status, 403, 'paid-tier acknowledgement is required');
  env.TRANSLATION_GEMINI_PAID_TIER = 'true';
  assert.equal((await post('bob', { ...reviewBody, expectedUid: 'bob' }, '?action=review')).status, 409);
  assert.equal((await post('alice', { ...reviewBody, consent: false }, '?action=review')).status, 400);
  let release; slow = new Promise(resolve => { release = resolve; });
  const first = post('alice', reviewBody, '?action=review');
  while (!requests) await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal((await post('alice', reviewBody, '?action=review')).status, 409); release(); slow = null;
  assert.equal((await first).status, 200); assert.equal(requests, 1);
  const cached = await post('alice', reviewBody, '?action=review'); assert.equal((await cached.json()).cached, true); assert.equal(requests, 1);
  const dayKey = [...states.keys()].find(key => key.startsWith('translationUsage/day-')); assert.ok(states.get(dayKey).reserved > 10000);
  const badOutput = (finishReason, checkedSegmentIds) => ({ candidates: [{ finishReason, content: { parts: [{ text: JSON.stringify({ checkedSegmentIds, issues: [], limitations: 'Caution' }) }] } }] });
  for (const output of [badOutput('MAX_TOKENS', ['a']), badOutput('STOP', ['unknown']), badOutput('STOP', []), badOutput('STOP', ['a', 'a'])]) assert.throws(() => parseGeminiReview(output, ['a']));
  const changed = { ...input, expectedVersion: 1, targets: input.targets.map(item => ({ ...item, text: item.text + ' ተወሳኺ።' })) }; assert.equal((await post('alice', changed)).status, 200);
  const secondReview = { ...reviewBody, expectedVersion: 2 };
  states.set(dayKey, { reserved: 250000 }); assert.equal((await post('alice', secondReview, '?action=review')).status, 429); assert.equal(requests, 1);
  states.set(dayKey, { reserved: 0 });
  const monthKey = [...states.keys()].find(key => key.startsWith('translationUsage/month-')), monthlyUsed = states.get(monthKey).reserved;
  states.set(monthKey, { reserved: 5000000 }); assert.equal((await post('alice', secondReview, '?action=review')).status, 429); assert.equal(requests, 1);
  states.set(monthKey, { reserved: monthlyUsed }); responseMode = 'truncated'; assert.equal((await post('alice', secondReview, '?action=review')).status, 502); assert.equal(requests, 2);
  const reserved = states.get(dayKey).reserved; assert.ok(reserved > 0); responseMode = 'ok'; assert.equal((await post('alice', secondReview, '?action=review')).status, 200); assert.ok(states.get(dayKey).reserved > reserved, 'failed request reservations remain counted');
  const thirdDraft = { ...changed, expectedVersion: 2, targets: changed.targets.map(item => ({ ...item, text: item.text + ' ሓድሽ።' })) };
  assert.equal((await post('alice', thirdDraft)).status, 200);
  states.set('translationSettings/budget', { daily: 0, monthly: 5000000, version: 1, updatedAt: Date.now() });
  const callsBeforePause = requests;
  assert.equal((await post('alice', { ...reviewBody, expectedVersion: 3 }, '?action=review')).status, 429); assert.equal(requests, callsBeforePause, 'legacy AI review also uses the saved admin budget');
  states.delete('translationSettings/budget');
  assert.equal([...states.keys()].some(key => /^(books|orders|library)\//.test(key)), false, 'draft review cannot publish or create purchases');
  const edition = { sourceId: input.sourceId, expectedUid: 'alice', expectedVersion: 3, title: 'ዓናንሲ', translatorName: 'Reviewed translator', reviewedByFluentReader: true };
  assert.equal((await post('bob', { ...edition, expectedUid: 'bob' }, '?action=edition')).status, 409);
  assert.equal((await post('alice', { ...edition, reviewedByFluentReader: false }, '?action=edition')).status, 400);
  assert.equal((await post('alice', { ...edition, expectedVersion: 1 }, '?action=edition')).status, 409);
  const created = await post('alice', edition, '?action=edition'); assert.equal(created.status, 200);
  const result = await created.json(); assert.equal(result.created, true);
  assert.equal(states.get('books/' + result.bookId).status, 'draft');
  assert.equal(states.get('books/' + result.bookId).language, 'Tigrinya');
  const policy = states.get('platformBookRevenue/' + result.bookId); assert.equal(policy.recipient, 'platform'); assert.equal(policy.ownerUid, 'alice');
  const chapters = [...states.entries()].filter(([key]) => key.startsWith('books/' + result.bookId + '/chapters/')); assert.equal(chapters.length, 2); assert.match(chapters[1][1].content, /License: CC BY 3.0/);
  const duplicate = await post('alice', edition, '?action=edition'); assert.equal((await duplicate.json()).created, false);
  assert.equal([...states.keys()].filter(key => /^books\/[^/]+$/.test(key)).length, 1);
  const recipient = await GET(new NextRequest('https://afrobs.com/api/translations?view=edition&id=' + result.bookId, { headers: { authorization: 'Bearer alice' } })); assert.equal((await recipient.json()).recipient, 'platform');
  states.set('bookDeletions/' + result.bookId, { status: 'complete' }); assert.equal((await post('alice', edition, '?action=edition')).status, 409);
});
