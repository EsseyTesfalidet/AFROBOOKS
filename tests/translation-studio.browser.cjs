const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright'), { build } = require('esbuild');
const fs = require('node:fs'), http = require('node:http'), assert = require('node:assert/strict');
async function main() {
  const bundle = await build({ bundle: true, write: false, platform: 'browser', format: 'iife', loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' }, stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React from 'react';import {createRoot} from 'react-dom/client';import Studio from './components/translations/TranslationStudio';import {useAuthStore} from './store/authStore';
    window.login=(uid,role='admin')=>useAuthStore.setState({firebaseUser:uid?{uid}:null,userProfile:uid?{uid,role,status:'active'}:null,loading:false});window.login(null);createRoot(document.getElementById('root')).render(<Studio/>);
  ` }, plugins: [{ name: 'fixtures', setup(builder) {
    builder.onResolve({ filter: /^next\/(link|image)$/ }, ({ path }) => ({ path, namespace: 'fixture' }));
    builder.onResolve({ filter: /^@\/lib\/firebase\/request$/ }, () => ({ path: 'request', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ resolveDir: process.cwd(), loader: 'jsx', contents: path === 'next/link' ? "import React from 'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}" : path === 'next/image' ? "import React from 'react';export default function Image({unoptimized,...props}){return <img {...props}/>}" : `import {useAuthStore} from '@/store/authStore';async function call(url,options={}){const response=await fetch(url,{...options,headers:{...options.headers,'X-Fixture-Uid':useAuthStore.getState().firebaseUser?.uid||''}});const data=await response.json();if(!response.ok)throw Error(data.error);return data;}export const authenticatedGet=url=>call(url);export const authenticatedPost=(url,body)=>call(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});` }));
  } }] });
  const css = (await require('postcss')([require('tailwindcss')]).process(fs.readFileSync('app/globals.css', 'utf8').replace(/^@import.*$/gm, ''), { from: 'app/globals.css' })).css + fs.readFileSync('components/translations/translation-studio.css', 'utf8');
  const image = 'data:image/jpeg;base64,' + (await require('sharp')({ create: { width: 300, height: 450, channels: 3, background: '#b39a66' } }).jpeg().toBuffer()).toString('base64');
  const states = new Map(), calls = [], publishedBooks = new Map();
  const lostResponses = new Set(), generationCalls = new Map();
  let spending = { version: 0, updatedAt: null, dailyLimit: .25, monthlyLimit: 5 };
  const budget = () => ({ ...spending, requestLimit: .1, dailyUsed: .05, monthlyUsed: .1, dailyRemaining: Math.max(0, spending.dailyLimit - .05), monthlyRemaining: Math.max(0, spending.monthlyLimit - .1), utcDay: '2026-11-27', utcMonth: '2026-11' });
  const manifest = [{ index: 0, title: 'First chapter', firstPart: 0, lastPart: 0 }, { index: 1, title: 'Second chapter', firstPart: 1, lastPart: 1 }];
  const key = (uid, source, language, model = 'gemini-3.5-flash-lite') => `${uid}:${source}:${language}:${model}`;
  const initial = body => ({ id: key(body.expectedUid, body.sourceId, body.language, body.modelId), draftEpoch: body.expectedDraftEpoch || 0, sourceId: body.sourceId, language: body.language, modelId: body.modelId, title: 'ነዊሕ ሰብኣይ', editorCredit: 'AfroNarra editorial team', price: 25, version: 0, cursor: 0, totalParts: 2, reviewedChapters: [], edits: {}, samples: {}, bookId: null });
  const server = http.createServer(async (request, response) => {
    if (request.url === '/app.js') { response.setHeader('Content-Type', 'application/javascript'); return response.end(bundle.outputFiles[0].text); }
    if (request.url.startsWith('/fonts/')) { const file = 'public' + request.url; if (fs.existsSync(file)) return response.end(fs.readFileSync(file)); }
    if (request.url.startsWith('/api/admin/translations')) {
      const uid = request.headers['x-fixture-uid'], url = new URL(request.url, 'http://fixture'); calls.push({ uid, method: request.method }); response.setHeader('Content-Type', 'application/json');
      const json = value => response.end(JSON.stringify(value));
      if (!uid) { response.statusCode = 401; return json({ error: 'Sign in' }); }
      if (request.method === 'GET' && url.searchParams.get('view') === 'budget') return json(budget());
      if (url.searchParams.get('view') === 'projects') return json({ projects: [...states.entries()].filter(([id, value]) => id.startsWith(uid + ':') && !value.deletedAt).map(([projectId, value]) => ({ ...value, projectId, isRunning: value.leaseUntil > Date.now() })), pendingDeletions: [] });
      if (request.method === 'GET') {
        const sourceId = url.searchParams.get('sourceId'), language = url.searchParams.get('language'), model = url.searchParams.get('modelId') || 'gemini-3.5-flash-lite';
        const record = states.get(key(uid, sourceId, language, model)), project = record?.deletedAt ? null : record || null;
        if (url.searchParams.get('view') === 'samples') { const part = Number(url.searchParams.get('part') || '0'); return json({ sourceText: 'A child has two books.', quotes: ['gemini-3.8-flash', 'gemini-3.1-pro-preview', 'gemini-3.5-flash-lite'].map(modelId => ({ modelId, reservationUsd: .07 })), samples: [...states.values()].filter(item => !item.deletedAt && item.sourceId === sourceId && item.language === language && states.get(key(uid, sourceId, language, item.modelId)) === item).flatMap(item => item.samples?.[part] ? [item.samples[part]] : []) }); }
        if (url.searchParams.get('view') === 'cover') return json({ url: project?.coverPath ? image : null });
        if (url.searchParams.has('chapter')) { const index = Number(url.searchParams.get('chapter')), saved = project?.edits?.[index]; return json({ index, title: saved?.title || 'ክፋል ' + (index + 1), sourceTitle: manifest[index].title, sourceText: 'A child has two books.\n\nShe walks home.', text: saved?.text || (project?.cursor > index ? 'እቲ ቆልዓ ክልተ መጻሕፍቲ ኣለዎ።' : ''), ready: project?.cursor > index, version: saved?.version || 0, reviewed: project?.reviewedChapters.includes(index), report: { blockers: 0, warnings: 0, issues: [] } }); }
        return json({ project, draftEpoch: record?.draftEpoch || 0, modelId: model, estimate: { textUpperUsd: .14, sectionUpperUsd: .07, coverReservationUsd: .1 }, chapters: manifest, sourceHash: 'a'.repeat(64), sourceWords: 1500, totalParts: 2, suggestedPrice: 25, generationAvailable: true, reason: 'Configured', restrictedSource: false, budget: budget() });
      }
      let raw = ''; for await (const chunk of request) raw += chunk; const body = JSON.parse(raw); assert.equal(body.expectedUid, uid);
      if (body.action === 'budget') { if (body.expectedVersion !== spending.version) { response.statusCode = 409; return json({ error: 'Budget changed. Reload.' }); } spending = { version: spending.version + 1, updatedAt: Date.now(), dailyLimit: body.dailyCents / 100, monthlyLimit: body.monthlyCents / 100 }; return json(budget()); }
      if (body.action === 'delete') {
        const draft = states.get(body.projectId); assert.ok(draft); assert.equal(body.confirmed, true); assert.equal(body.expectedVersion, draft.version); assert.equal(body.expectedDraftEpoch, draft.draftEpoch);
        states.set(body.projectId, { id: draft.id, sourceId: draft.sourceId, language: draft.language, modelId: draft.modelId, draftEpoch: draft.draftEpoch + 1, deletedAt: Date.now(), cleanupComplete: true });
        return json({ deleted: true, projectId: draft.id });
      }
      const id = key(uid, body.sourceId, body.language, body.modelId);
      let project = states.get(id);
      assert.equal(body.expectedDraftEpoch, project?.draftEpoch || 0);
      if (project?.deletedAt) project = undefined;
      if (body.action === 'sample') { project ||= initial(body); project.samples[body.part] ||= { modelId: body.modelId, part: body.part, title: 'ሓድሽ ትርጉም', translatedText: 'እዚ ናይ ገምጋም ጽሑፍ እዩ።', sourceText: 'A child has two books.', createdAt: Date.now(), costUsd: .002, warnings: [] }; states.set(id, project); return json({ sample: project.samples[body.part], cached: false }); }
      if (body.action === 'generate') {
        assert.equal(body.consent, true); await new Promise(resolve => setTimeout(resolve, 350));
        project ||= initial(body);
        if (body.expectedCursor !== project.cursor || project.leaseUntil > Date.now()) { response.statusCode = 409; return json({ error: 'The section is already running or saved.' }); }
        const callKey = id + ':' + body.expectedCursor; generationCalls.set(callKey, (generationCalls.get(callKey) || 0) + 1);
        if (body.expectedCursor === 1 && !lostResponses.has(id)) {
          assert.equal(body.expectedCursor, project.cursor); lostResponses.add(id); project.leaseUntil = Date.now() + 10000; states.set(id, project);
          setTimeout(() => { project.cursor++; project.version++; project.leaseUntil = 0; states.set(id, project); }, 150);
          response.writeHead(200, { 'Content-Type': 'application/json' }); response.write('{"cursor":');
          setTimeout(() => response.destroy(), 20); return;
        }
        assert.equal(body.expectedCursor, project.cursor); project.cursor++; project.version++; states.set(id, project); return json({ cursor: project.cursor, totalParts: 2 });
      }
      assert.ok(project); project.version++;
      if (body.action === 'cover') { assert.equal(body.consent, true); project.coverPath = 'private-cover'; }
      if (body.action === 'price') project.priceResearch = { method: 'market_comparison', checkedAt: Date.now(), suggestedPrice: 25, explanation: 'Current catalog and ebook reference prices.', comparables: [{ title: 'Comparable published ebook', price: 199, url: 'https://books.google.com/books?id=fixture', source: 'Google Books retail price' }] };
      if (body.action === 'save') { project.edits[body.chapter] = { title: body.title, text: body.text, version: body.expectedVersion + 1 }; project.reviewedChapters = project.reviewedChapters.filter(i => i !== body.chapter); }
      if (body.action === 'review') project.reviewedChapters = [...new Set([...project.reviewedChapters, body.chapter])];
      if (body.action === 'details') Object.assign(project, { title: body.title, editorCredit: body.editorCredit, price: body.price });
      if (body.action === 'publish') { assert.equal(body.rightsConfirmed, true); assert.equal(project.reviewedChapters.length, 2); assert.equal(project.price, 25); project.bookId = 'translated-fixture'; publishedBooks.set(project.bookId, JSON.stringify(project)); }
      return json({ saved: true, bookId: project.bookId });
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#111411}#root{padding:16px;box-sizing:border-box}*{box-sizing:border-box}${css}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.getByRole('link', { name: 'Sign in', exact: true }).waitFor(); assert.equal(calls.length, 0);
    for (const role of ['buyer', 'seller', 'both']) { await page.evaluate(role => window.login('reader', role), role); await page.getByRole('link', { name: 'Sign in', exact: true }).waitFor(); assert.equal(calls.length, 0); }
    await page.evaluate(() => window.login('alice'));
    await page.locator('summary').filter({ hasText: 'AI spending limits' }).click();
    const daily = page.getByRole('textbox', { name: /Daily AI limit/ }), monthly = page.getByRole('textbox', { name: /Monthly AI limit/ });
    await daily.fill('-1'); assert.equal(await page.getByRole('button', { name: 'Save spending limits', exact: true }).isDisabled(), true);
    await daily.fill('2.00'); await monthly.fill('20.00'); await page.getByRole('button', { name: 'Save spending limits', exact: true }).click();
    await page.getByText('Spending limits saved. They apply to new AI requests immediately.', { exact: true }).waitFor();
    await page.getByText(/Limits: \$2.00\/UTC day and \$20.00\/UTC month/).waitFor();
    await page.getByRole('button', { name: 'Test selected model', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Test selected model', exact: true }).click();
    await page.getByRole('region', { name: 'Model sample comparison', exact: true }).getByRole('heading', { name: 'Gemini 3.8 Flash', exact: true }).waitFor();
    const modelChoice = page.getByRole('combobox', { name: /Translation model/ });
    await modelChoice.selectOption('gemini-3.1-pro-preview'); await page.getByRole('button', { name: 'Test selected model', exact: true }).click();
    await page.getByRole('region', { name: 'Model sample comparison', exact: true }).getByRole('heading', { name: 'Gemini 3.1 Pro Preview', exact: true }).waitFor();
    assert.equal(await page.getByRole('region', { name: 'Model sample comparison', exact: true }).getByRole('article').count(), 2);
    await modelChoice.selectOption('gemini-3.8-flash'); await page.getByRole('button', { name: 'Open saved sample · no AI charge', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Generate book draft', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Generate book draft', exact: true }).click();
    await page.getByRole('button', { name: 'Pause generation', exact: true }).click();
    await page.getByRole('button', { name: 'Resume generation', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Resume generation', exact: true }).click();
    await page.getByRole('button', { name: 'Draft generated', exact: true }).waitFor();
    assert.equal(lostResponses.size, 1); assert.ok([...generationCalls.values()].every(count => count === 1), 'a lost response is recovered by reads without repeating a paid section');
    await page.getByRole('img', { name: /cover preview/ }).waitFor(); await page.getByText('Comparable published ebook', { exact: true }).waitFor();
    const text = page.getByRole('textbox', { name: /Gemini translation/ });
    await text.fill('እዚ ብኣዳላዊ ዝተኣረመ ጽሑፍ እዩ።');
    await daily.fill('3.00'); await page.getByRole('button', { name: 'Save spending limits', exact: true }).click();
    await page.getByText(/Limits: \$3.00\/UTC day and \$20.00\/UTC month/).waitFor();
    assert.equal(await text.inputValue(), 'እዚ ብኣዳላዊ ዝተኣረመ ጽሑፍ እዩ።', 'updating the global budget preserves unsaved chapter text');
    await page.getByRole('button', { name: 'Save chapter edits', exact: true }).click();
    await page.getByText('Chapter edits saved.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Mark reviewed & next', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Translation chapter"]').value === '1');
    await page.getByRole('button', { name: 'Mark reviewed & next', exact: true }).click();
    await page.getByText('2/2 chapters generated · 2 reviewed', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Publish translated edition', exact: true }).isDisabled(), true);
    await page.getByLabel(/I have reviewed every chapter/).check();
    await page.getByRole('button', { name: 'Publish translated edition', exact: true }).click();
    await page.getByRole('link', { name: 'View published edition', exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'View published edition', exact: true }).getAttribute('href'), '/book/translated-fixture');
    for (const width of [320, 390, 844, 1280]) { await page.setViewportSize({ width, height: width === 844 ? 390 : 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `Editor fits ${width}px`); }
    await page.getByLabel('Translation chapter', { exact: true }).selectOption('0'); await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('ብኣዳላዊ'));
    await page.reload(); await page.evaluate(() => window.login('alice')); await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('ብኣዳላዊ'));
    await page.locator('summary').filter({ hasText: 'AI spending limits' }).click(); assert.equal(await daily.inputValue(), '3.00'); assert.equal(await monthly.inputValue(), '20.00');
    await page.locator('summary').filter({ hasText: 'Your saved translations' }).click();
    const flashRow = page.locator('.translation-saved-row').filter({ hasText: 'Gemini 3.8 Flash' });
    page.once('dialog', dialog => dialog.dismiss()); await flashRow.getByRole('button', { name: 'Delete draft', exact: true }).click();
    assert.equal(await flashRow.count(), 1, 'cancel leaves the draft available');
    const publishedCopy = publishedBooks.get('translated-fixture');
    page.once('dialog', dialog => dialog.accept()); await flashRow.getByRole('button', { name: 'Delete draft', exact: true }).click();
    await page.getByText('Draft deleted. Published editions and reader purchases are kept.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Generate book draft', exact: true }).waitFor();
    assert.equal(await text.inputValue(), ''); assert.equal(await flashRow.count(), 0);
    assert.equal(publishedBooks.get('translated-fixture'), publishedCopy);
    assert.equal(await page.locator('.translation-saved-row').filter({ hasText: 'Gemini 3.1 Pro Preview' }).count(), 1, 'other model drafts remain');
    await page.reload(); await page.evaluate(() => window.login('alice'));
    await page.getByRole('button', { name: 'Generate book draft', exact: true }).waitFor(); assert.equal(await text.inputValue(), '');
    await page.getByRole('button', { name: 'Generate book draft', exact: true }).click(); await page.getByRole('button', { name: 'Draft generated', exact: true }).waitFor();
    assert.ok(!(await text.inputValue()).includes('ብኣዳላዊ'), 'explicit fresh generation does not restore deleted edits');
    assert.equal(publishedBooks.get('translated-fixture'), publishedCopy);
    await page.evaluate(() => window.login('bob')); await page.getByRole('button', { name: 'Generate book draft', exact: true }).waitFor(); assert.equal(await text.inputValue(), '');
    await page.evaluate(() => window.login(null)); await page.getByRole('link', { name: 'Sign in', exact: true }).waitFor(); assert.ok(!(await page.textContent('body')).includes('ብኣዳላዊ'));
    assert.deepEqual(errors, []); console.log('PASS confirmed/cancelled draft deletion, published copy protection, fresh generation after deletion, lost-response recovery, spending limits, samples, editing/review, publication, account isolation and 320–1280px layouts.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
