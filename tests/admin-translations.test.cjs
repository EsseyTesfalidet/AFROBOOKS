const { test } = require('node:test'), assert = require('node:assert/strict');
const { build } = require('esbuild'), vm = require('node:vm'), path = require('node:path'), { createRequire } = require('node:module');
const { NextRequest } = require('next/server');
const sharp = require('sharp');

test('admin generates whole books, preserves edits, reviews chapters, creates private covers, researches prices and publishes platform editions', async () => {
  const states = new Map(), files = new Map(), providerRequests = []; let sourceReads = 0, generationCalls = 0, coverCalls = 0, mode = 'ok', pause = null;
  const fixtureArt = await sharp({ create: { width: 900, height: 1350, channels: 3, background: '#725937' } }).png().toBuffer();
  const snap = key => ({ id: key.split('/').at(-1), ref: db.doc(key), exists: states.has(key), data: () => states.get(key) });
  function collection(prefix, filters = [], limit = Infinity) {
    return { doc: id => db.doc(prefix + '/' + id), where: (field, op, value) => collection(prefix, [...filters, { field, op, value }], limit), limit: count => collection(prefix, filters, count), get: async () => {
      const docs = [...states.keys()].filter(key => key.startsWith(prefix + '/') && !key.slice(prefix.length + 1).includes('/') && filters.every(filter => filter.op === '==' ? states.get(key)[filter.field] === filter.value : false)).slice(0, limit).map(snap);
      return { docs, empty: docs.length === 0, size: docs.length };
    } };
  }
  const db = {
    doc(key) { return { key, id: key.split('/').at(-1), get: async () => snap(key), collection: name => collection(key + '/' + name) }; }, collection,
    async runTransaction(fn) {
      const writes = [];
      const result = await fn({ get: ref => ref.get(), getAll: (...refs) => Promise.all(refs.map(ref => ref.get())), set: (ref, value, options) => writes.push({ key: ref.key, value, merge: options?.merge }), update: (ref, value) => writes.push({ key: ref.key, value, merge: true }), create: (ref, value) => { assert.equal(states.has(ref.key), false); writes.push({ key: ref.key, value }); }, delete: ref => writes.push({ key: ref.key, remove: true }) });
      for (const write of writes) { if (write.remove) states.delete(write.key); else states.set(write.key, write.merge ? { ...states.get(write.key), ...write.value } : write.value); }
      return result;
    },
  };
  for (const [uid, role] of [['alice', 'admin'], ['bob', 'admin'], ['creator', 'seller'], ['reader', 'buyer']]) states.set('users/' + uid, { role, status: 'active' });
  states.set('books/comparable-ti', { title: 'Published Tigrinya edition', language: 'Tigrinya', price: 299, status: 'live', sellerId: 'creator' });
  const shortContent = { chapters: [{ id: 'one', title: 'First chapter', content: '<p>The child has 2 books.</p><p>She walks home.</p>' }, { id: 'two', title: 'Second chapter', content: '<p>A friend brings 3 flowers.</p>' }], tracks: [] };
  const longContent = { chapters: [{ id: 'long', title: 'Long chapter', content: Array.from({ length: 30 }, (_, i) => `<p>Paragraph ${i}: ${'A long original sentence about the village and its people. '.repeat(12)}</p>`).join('') }], tracks: [] };
  const bucket = { name: 'fixture.firebasestorage.app', file(key) { return {
    download: async () => { if (key.startsWith('free-library/books/')) { sourceReads++; return [Buffer.from(JSON.stringify(key.includes('anansi-and-wisdom') ? longContent : shortContent))]; } if (!files.has(key)) throw Error('Missing fixture file'); return [files.get(key)]; },
    save: async bytes => files.set(key, Buffer.from(bytes)), delete: async () => files.delete(key),
  }; } };
  const fixture = { getAdminDb: async () => db, getAdminBucket: async () => bucket, getAdminAuth: async () => ({ verifyIdToken: async uid => { if (!states.has('users/' + uid)) throw Error('invalid'); return { uid }; } }) };
  const env = { TRANSLATION_GEMINI_API_KEY: 'fixture-key', TRANSLATION_AI_ENABLED: 'true', TRANSLATION_GEMINI_PAID_TIER: 'true' };
  const fetch = async (url, options) => {
    if (url.startsWith('https://www.googleapis.com/books/')) return new Response(JSON.stringify({ items: [{ id: 'retail_book_123', volumeInfo: { title: 'Comparable ebook' }, saleInfo: { retailPrice: { amount: 1.99, currencyCode: 'USD' } } }] }));
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com'); assert.equal(options.headers['x-goog-api-key'], 'fixture-key'); assert.ok(!url.includes('fixture-key'));
    const body = JSON.parse(options.body);
    providerRequests.push({ url, body });
    if (url.includes('flash-lite-image')) { coverCalls++; return new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ inlineData: { mimeType: 'image/png', data: fixtureArt.toString('base64') } }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 1120 } })); }
    generationCalls++; if (pause) await pause;
    const input = JSON.parse(body.contents[0].parts[0].text), targetTi = input.targetLanguage === 'Tigrinya' || input.targetLanguage === 'Amharic';
    const result = { title: targetTi ? 'ሓድሽ ትርጉም' : 'Translated book', chapters: input.chapters.map(chapter => ({ index: chapter.index, title: targetTi ? `ክፋል ${chapter.index + 1}` : `Translated chapter ${chapter.index + 1}` })), blocks: input.blocks.map(block => ({ id: block.id, text: (targetTi ? 'እዚ ብጌሚኒ ዝተተርጎመ ጽሑፍ እዩ። ' : 'Voici le texte traduit pour cette section. ') + (block.text.match(/\d+/g) || []).join(' ') })) };
    if (mode === 'missing') result.blocks.pop();
    return new Response(JSON.stringify({ candidates: [{ finishReason: mode === 'truncated' ? 'MAX_TOKENS' : 'STOP', content: { parts: [{ text: JSON.stringify(result) }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 200 } }));
  };
  const bundle = await build({ bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', stdin: { resolveDir: process.cwd(), loader: 'ts', contents: "export {GET,POST} from './app/api/admin/translations/route';export {sourceBookParts,translationParagraphs,joinTranslationBlocks} from './lib/server/adminTranslationSource';export {platformTranslationRevenue} from './lib/stripe/bookRevenue';" }, plugins: [{ name: 'fixtures', setup(builder) {
    builder.onResolve({ filter: /^@\/lib\/firebase\/admin$/ }, () => ({ path: 'admin', namespace: 'fixture' }));
    builder.onResolve({ filter: /^@\/lib\/server\/watch$/ }, () => ({ path: 'limit', namespace: 'fixture' }));
    builder.onResolve({ filter: /^server-only$/ }, () => ({ path: 'server', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ loader: 'js', contents: path === 'admin' ? 'export const getAdminDb=()=>globalThis.fixture.getAdminDb();export const getAdminBucket=()=>globalThis.fixture.getAdminBucket();export const getAdminAuth=()=>globalThis.fixture.getAdminAuth();' : path === 'limit' ? 'export const watchRateLimit=async()=>{};' : 'export {};' }));
  } }] });
  const loaded = { exports: {} }; vm.runInNewContext(bundle.outputFiles[0].text, { module: loaded, exports: loaded.exports, require: createRequire(path.resolve('package.json')), fixture, process: { ...process, env }, fetch, console, Buffer, URL, URLSearchParams, AbortSignal, setTimeout, clearTimeout });
  const { GET, POST, sourceBookParts, joinTranslationBlocks, platformTranslationRevenue } = loaded.exports;
  const get = (uid, sourceId = 'a-very-tall-man', language = 'ti', extra = '', country = 'US', modelId = 'gemini-3.5-flash-lite') => GET(new NextRequest(`https://afrobs.com/api/admin/translations?sourceId=${sourceId}&language=${language}&modelId=${modelId}${extra}`, { headers: { ...(uid ? { authorization: 'Bearer ' + uid } : {}), ...(country ? { 'x-vercel-ip-country': country } : {}) } }));
  const post = (action, extra = {}, uid = 'alice', sourceId = 'a-very-tall-man', language = 'ti', origin = 'https://afrobs.com') => POST(new NextRequest('https://afrobs.com/api/admin/translations', { method: 'POST', headers: { authorization: 'Bearer ' + uid, 'content-type': 'application/json', origin, 'x-vercel-ip-country': 'US' }, body: JSON.stringify({ action, sourceId, language, expectedUid: uid, ...extra }) }));
  const workspace = async (sourceId = 'a-very-tall-man', language = 'ti') => (await get('alice', sourceId, language)).json();
  assert.equal((await get()).status, 401); for (const uid of ['reader', 'creator']) assert.equal((await get(uid)).status, 403); assert.equal(sourceReads, 0);
  assert.equal((await get('alice', '../private')).status, 400); assert.equal((await get('alice', 'the-time-machine', 'ti', '', 'ER')).status, 403);
  assert.equal((await get('alice', 'a-very-tall-man', 'unknown')).status, 400); assert.equal((await get('alice', 'a-very-tall-man', 'en')).status, 400);
  let w = await workspace(); assert.equal(w.project, null); assert.equal(w.chapters.length, 2);
  assert.equal((await post('generate', { expectedCursor: 0, consent: false })).status, 400);
  assert.equal((await post('generate', { expectedCursor: 0, consent: true, expectedUid: 'bob' })).status, 409);
  assert.equal((await post('generate', { expectedCursor: 0, consent: true }, 'alice', 'a-very-tall-man', 'ti', 'https://evil.example')).status, 403);
  mode = 'missing'; assert.equal((await post('generate', { expectedCursor: 0, consent: true })).status, 502); w = await workspace(); assert.equal(w.project.cursor, 0);
  mode = 'truncated'; assert.equal((await post('generate', { expectedCursor: 0, consent: true })).status, 502); mode = 'ok';
  const before = generationCalls; let release; pause = new Promise(resolve => { release = resolve; }); const generating = post('generate', { expectedCursor: 0, consent: true });
  while (generationCalls === before) await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal((await post('generate', { expectedCursor: 0, consent: true })).status, 409); release(); pause = null; assert.equal((await generating).status, 200);
  w = await workspace(); assert.equal(w.project.cursor, w.totalParts); assert.equal((await (await get('bob')).json()).project, null);
  assert.equal((await post('generate', { expectedCursor: 0, consent: true })).status, 409, 'a saved section is not charged again');
  let chapter = await (await get('alice', 'a-very-tall-man', 'ti', '&chapter=0')).json(); assert.ok(chapter.text.includes('ጽሑፍ')); assert.equal(chapter.ready, true);
  assert.equal((await post('save', { chapter: 0, expectedVersion: 1, title: 'Edited heading', text: 'Edited text' })).status, 409);
  const edited = 'እዚ ብኣዳላዊ ዝተኣረመ ጽሑፍ እዩ። 2';
  assert.equal((await post('save', { chapter: 0, expectedVersion: 0, title: 'ዝተኣረመ ክፋል', text: edited })).status, 200);
  assert.equal((await post('review', { chapter: 0, expectedVersion: 0, confirmed: true })).status, 409);
  assert.equal((await post('review', { chapter: 0, expectedVersion: 1, confirmed: true })).status, 200);
  assert.equal((await post('review', { chapter: 1, expectedVersion: 0, confirmed: true })).status, 200);
  assert.equal((await post('cover', { consent: true })).status, 200); assert.equal(coverCalls, 1); assert.equal((await post('cover', { consent: true })).status, 200); assert.equal(coverCalls, 1);
  const preview = await (await get('alice', 'a-very-tall-man', 'ti', '&view=cover')).json(); assert.ok(preview.url.startsWith('data:image/jpeg;base64,'));
  const image = await sharp(Buffer.from(preview.url.split(',')[1], 'base64')).metadata(); assert.equal(image.width, 900); assert.equal(image.height, 1350);
  const research = await post('price'); assert.equal(research.status, 200); assert.equal((await research.json()).method, 'market_comparison');
  w = await workspace(); const publish = { expectedVersion: w.project.version, title: 'ተዳልዩ ዝተሓትመ', editorCredit: 'AfroNarra editors', price: 25, rightsConfirmed: true, rightsEvidence: '' };
  assert.equal([...states.keys()].filter(key => /^books\/[^/]+$/.test(key)).length, 1, 'generation does not publish anything');
  assert.equal((await post('publish', { ...publish, rightsConfirmed: false })).status, 400);
  assert.equal((await post('publish', { ...publish, title: 'ነዊሕ биг ሰብ' })).status, 422, 'unexpected Cyrillic in an Ethiopic title needs correction before publishing');
  const published = await post('publish', publish); assert.equal(published.status, 200); const edition = await published.json();
  const policy = states.get('platformBookRevenue/' + edition.bookId); assert.equal(platformTranslationRevenue(policy, 'alice').recipient, 'platform'); assert.equal(policy.language, 'ti');
  assert.equal(states.get('books/' + edition.bookId).status, 'live'); assert.equal(states.get('books/' + edition.bookId).price, 25);
  assert.match(states.get('books/' + edition.bookId + '/chapters/section-1').content, /ብኣዳላዊ/); assert.ok([...files.keys()].some(key => key.startsWith('covers/alice/' + edition.bookId + '/')));
  assert.equal((await post('save', { chapter: 0, expectedVersion: 1, title: 'ዝተኣረመ', text: edited + ' ለውጢ።' })).status, 200); w = await workspace(); assert.ok(!w.project.reviewedChapters.includes(0));
  assert.equal((await post('publish', { ...publish, expectedVersion: w.project.version })).status, 422, 'editing requires renewed review');
  const projects = await (await get('alice', 'a-very-tall-man', 'ti', '&view=projects')).json(); assert.equal(projects.projects.length, 1);
  assert.equal((await (await get('bob', 'a-very-tall-man', 'ti', '&view=projects')).json()).projects.length, 0);
  // Preparing a US-only source never implicitly clears worldwide publication.
  const classic = 'the-time-machine';
  assert.equal((await post('generate', { expectedCursor: 0, consent: true }, 'alice', classic)).status, 200);
  assert.equal((await post('cover', { consent: true }, 'alice', classic)).status, 200);
  assert.equal((await post('price', {}, 'alice', classic)).status, 200);
  for (const chapter of [0, 1]) assert.equal((await post('review', { chapter, expectedVersion: 0, confirmed: true }, 'alice', classic)).status, 200);
  const classicWorkspace = await workspace(classic), classicInput = { ...publish, expectedVersion: classicWorkspace.project.version, price: 99 };
  assert.equal((await post('publish', classicInput, 'alice', classic)).status, 422);
  assert.equal((await post('publish', { ...classicInput, expectedVersion: classicInput.expectedVersion - 1, rightsEvidence: 'Documented clearance for this exact source edition, including original text and translation rights in all territories offered for sale.' }, 'alice', classic)).status, 409);
  const approvedClassic = await post('publish', { ...classicInput, rightsEvidence: 'Documented clearance for this exact source edition, including original text and translation rights in all territories offered for sale.' }, 'alice', classic);
  assert.equal(approvedClassic.status, 200); const classicEdition = await approvedClassic.json();
  assert.equal(platformTranslationRevenue(states.get('platformBookRevenue/' + classicEdition.bookId), 'alice').recipient, 'platform');
  assert.equal((await get('alice', classic, 'ti', '', 'ER')).status, 403, 'even cached source access retains its original territory check');
  const pro = 'gemini-3.1-pro-preview', flash = 'gemini-3.8-flash';
  assert.equal((await get('alice', 'a-very-tall-man', 'ti', '', 'US', 'untrusted-model')).status, 400);
  assert.equal((await post('sample', { modelId: 'https://untrusted.example', part: 0, consent: true })).status, 400);
  assert.equal((await post('sample', { modelId: pro, part: 0, consent: false })).status, 400);
  assert.equal((await post('sample', { modelId: pro, part: 200, consent: true })).status, 400);
  const proBefore = await (await get('alice', 'a-very-tall-man', 'ti', '', 'US', pro)).json(); assert.equal(proBefore.project, null);
  assert.ok(proBefore.estimate.textUpperUsd > w.estimate.textUpperUsd);
  const testsBefore = generationCalls;
  const tested = await post('sample', { modelId: pro, part: 0, consent: true }); assert.equal(tested.status, 200);
  const sample = await tested.json(); assert.equal(sample.cached, false); assert.equal(sample.sample.modelId, pro); assert.equal(sample.sample.costUsd, .0026);
  assert.ok(providerRequests.at(-1).url.includes('/' + pro + ':generateContent')); assert.equal(providerRequests.at(-1).body.generationConfig.thinkingConfig.thinkingLevel, 'LOW');
  assert.equal((await post('sample', { modelId: pro, part: 0, consent: true })).status, 200); assert.equal(generationCalls, testsBefore + 1, 'opening a saved sample never calls the model again');
  const sampleList = await (await get('alice', 'a-very-tall-man', 'ti', '&view=samples&part=0', 'US', flash)).json(); assert.equal(sampleList.samples.length, 1); assert.equal(sampleList.samples[0].modelId, pro);
  assert.equal((await (await get('bob', 'a-very-tall-man', 'ti', '&view=samples&part=0', 'US', pro)).json()).samples.length, 0);
  const proAfter = await (await get('alice', 'a-very-tall-man', 'ti', '', 'US', pro)).json(); assert.equal(proAfter.project.cursor, 0); assert.equal(proAfter.project.bookId, null); assert.equal(proAfter.project.reviewedChapters.length, 0);
  assert.equal((await post('generate', { modelId: pro, expectedCursor: 0, consent: true })).status, 200);
  assert.equal((await (await get('alice')).json()).project.id, w.project.id, 'the legacy draft is reopened at its existing ID');
  assert.match((await (await get('alice', 'a-very-tall-man', 'ti', '&chapter=0')).json()).text, /ብኣዳላዊ/);
  const long = await workspace('anansi-and-wisdom', 'fr'); assert.ok(long.totalParts > 2);
  const generatedBeforeLong = generationCalls; assert.equal((await post('generate', { expectedCursor: 0, consent: true }, 'alice', 'anansi-and-wisdom', 'fr')).status, 200);
  const resumed = await workspace('anansi-and-wisdom', 'fr'); assert.equal(resumed.project.cursor, 1); assert.equal(generationCalls, generatedBeforeLong + 1);
  const day = [...states.keys()].find(key => key.startsWith('translationUsage/day-')); states.set(day, { reserved: 250000 });
  assert.equal((await post('generate', { expectedCursor: 1, consent: true }, 'alice', 'anansi-and-wisdom', 'fr')).status, 429); assert.equal((await workspace('anansi-and-wisdom', 'fr')).project.cursor, 1);
  const beforeBlockedSample = generationCalls;
  assert.equal((await post('sample', { modelId: flash, part: 0, consent: true })).status, 429); assert.equal(generationCalls, beforeBlockedSample);
  assert.equal((await post('sample', { modelId: pro, part: 0, consent: true })).status, 200, 'cached samples open even when no new AI budget remains');
  states.set(day, { reserved: 0 });
  assert.equal((await post('generate', { expectedCursor: 1, consent: true }, 'alice', 'anansi-and-wisdom', 'fr')).status, 200);
  const continuity = JSON.parse(providerRequests.at(-1).body.contents[0].parts[0].text).continuityContext;
  assert.ok(continuity.source.length > 0); assert.ok(continuity.translation.length > 0); assert.ok(continuity.translation.length <= 400);
  const monthly = [...states.keys()].find(key => key.startsWith('translationUsage/month-')); states.set(monthly, { reserved: 5000000 });
  assert.equal((await post('sample', { modelId: flash, part: 0, consent: true })).status, 429);
  const original = 'A paragraph with preserved words and punctuation. '.repeat(80), split = sourceBookParts({ chapters: [{ id: 'long', title: 'Long', content: '<p>' + original + '</p><p>Next paragraph.</p>' }], tracks: [] });
  const joined = joinTranslationBlocks(split.parts.flatMap(part => part.blocks), block => block.text); assert.equal(joined, original.trim() + '\n\nNext paragraph.');
  assert.equal([...states.keys()].some(key => /^(orders|library|payouts)\//.test(key)), false, 'draft generation and publishing never charge or transfer money');
  // Admin limits are global, versioned and applied without redeployment.
  assert.equal((await get('reader', 'a-very-tall-man', 'ti', '&view=budget')).status, 403);
  const defaults = await (await get('alice', 'a-very-tall-man', 'ti', '&view=budget')).json();
  assert.equal(defaults.dailyLimit, .25); assert.equal(defaults.monthlyLimit, 5); assert.equal(defaults.version, 0); assert.equal(defaults.requestLimit, .1);
  const budgetPost = (values, uid = 'alice', origin = 'https://afrobs.com') => POST(new NextRequest('https://afrobs.com/api/admin/translations', { method: 'POST', headers: { authorization: 'Bearer ' + uid, 'content-type': 'application/json', origin }, body: JSON.stringify({ action: 'budget', expectedUid: uid, expectedVersion: 0, dailyCents: 200, monthlyCents: 2000, ...values }) }));
  for (const uid of ['reader', 'creator']) assert.equal((await budgetPost({}, uid)).status, 403);
  assert.equal((await budgetPost({}, 'alice', 'https://evil.example')).status, 403);
  assert.equal((await budgetPost({ expectedUid: 'bob' })).status, 409);
  for (const invalid of [{ dailyCents: -1 }, { dailyCents: 12.5 }, { dailyCents: 100001 }, { monthlyCents: 1000001 }, { request: 1000000 }, { expectedVersion: -1 }]) assert.equal((await budgetPost(invalid)).status, 400);
  const dBefore = states.get(day).reserved, mBefore = states.get(monthly).reserved;
  let update = await budgetPost({}); assert.equal(update.status, 200); let limits = await update.json();
  assert.equal(limits.dailyLimit, 2); assert.equal(limits.monthlyLimit, 20); assert.equal(limits.version, 1);
  assert.equal(states.get(day).reserved, dBefore); assert.equal(states.get(monthly).reserved, mBefore);
  assert.equal((await budgetPost({}, 'bob')).status, 409, 'an outdated admin form cannot overwrite a newer budget');
  assert.equal([...states.keys()].filter(key => key.startsWith('translationBudgetChanges/')).length, 1);
  assert.equal((await workspace('anansi-and-wisdom', 'fr')).budget.dailyLimit, 2);
  assert.equal((await post('generate', { expectedCursor: 2, consent: true }, 'alice', 'anansi-and-wisdom', 'fr')).status, 200, 'new generation immediately uses the raised limits');
  const stoppedAt = (await workspace('anansi-and-wisdom', 'fr')).project.cursor;
  update = await budgetPost({ expectedVersion: 1, dailyCents: 0 }); assert.equal(update.status, 200); limits = await update.json(); assert.equal(limits.dailyRemaining, 0);
  const callsAtPause = providerRequests.length;
  assert.equal((await post('generate', { expectedCursor: stoppedAt, consent: true }, 'alice', 'anansi-and-wisdom', 'fr')).status, 429);
  assert.equal((await post('sample', { modelId: flash, part: 0, consent: true })).status, 429);
  assert.equal((await post('cover', { consent: true, regenerate: true })).status, 429);
  assert.equal((await post('cover', { consent: true })).status, 200);
  assert.equal((await post('sample', { modelId: pro, part: 0, consent: true })).status, 200);
  assert.equal(providerRequests.length, callsAtPause, 'paused budgets permit cached work and never call providers');
  assert.equal((await workspace('anansi-and-wisdom', 'fr')).project.cursor, stoppedAt);
  update = await budgetPost({ expectedVersion: 2, dailyCents: 200, monthlyCents: 0 }); assert.equal(update.status, 200);
  assert.equal((await post('generate', { expectedCursor: stoppedAt, consent: true }, 'alice', 'anansi-and-wisdom', 'fr')).status, 429, 'a zero monthly limit also pauses generation');
  states.set('translationSettings/budget', { daily: 'unlimited', monthly: 20000000, version: 4, updatedAt: Date.now() });
  assert.equal((await post('generate', { expectedCursor: stoppedAt, consent: true }, 'alice', 'anansi-and-wisdom', 'fr')).status, 503, 'invalid persisted settings fail closed');
  assert.equal(providerRequests.length, callsAtPause);
});
