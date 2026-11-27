const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright'), { build } = require('esbuild');
const fs = require('node:fs'), http = require('node:http'), assert = require('node:assert/strict');
async function main() {
  const catalog = require('../content/free-library/catalog.json'), title = catalog.find(item => item.id === 'anansi-and-wisdom');
  const segments = [{ id: 'first', title: 'Page 1', text: 'Anansi has 2 pots.' }, { id: 'second', title: 'Page 2', text: 'The woman walks home.' }];
  const bundle = await build({ bundle: true, write: false, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' }, stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React from 'react';import {createRoot} from 'react-dom/client';import Studio from './components/translations/TranslationStudio';import Pricing from './components/seller/BookPricing';import {useAuthStore} from './store/authStore';
    window.login=(uid,role='admin')=>useAuthStore.setState({firebaseUser:uid?{uid}:null,userProfile:uid?{uid,role,status:'active'}:null,loading:false});window.login(null);const root=createRoot(document.getElementById('root'));root.render(<Studio/>);
    function PricingCheck(){const[price,setPrice]=React.useState(199);return <Pricing price={price} directSaleFee={15} platformOwned={true} onPriceChange={setPrice} onValidityChange={()=>{}}/>}window.checkPricing=()=>root.render(<PricingCheck/>);
  ` }, plugins: [{ name: 'fixtures', setup(builder) {
    builder.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'link', namespace: 'fixture' }));
    builder.onResolve({ filter: /^@\/lib\/firebase\/request$/ }, () => ({ path: 'request', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ resolveDir: process.cwd(), loader: 'jsx', contents: path === 'link' ? "import React from 'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}" : `import {useAuthStore} from '@/store/authStore';async function call(url,options={}){const response=await fetch(url,{...options,headers:{...options.headers,'X-Fixture-Uid':useAuthStore.getState().firebaseUser?.uid||''}});const data=await response.json();if(!response.ok)throw Error(data.error);return data;}export const authenticatedGet=url=>call(url);export const authenticatedPost=(url,body)=>call(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});` }));
  } }] });
  const css = (await require('postcss')([require('tailwindcss')]).process(fs.readFileSync('app/globals.css', 'utf8').replace(/^@import.*$/gm, ''), { from: 'app/globals.css' })).css + fs.readFileSync('app/app-appearance.css', 'utf8') + fs.readFileSync('app/app-themes.css', 'utf8');
  const states = new Map(), calls = [];
  const server = http.createServer(async (request, response) => {
    if (request.url === '/app.js') { response.setHeader('Content-Type', 'application/javascript'); return response.end(bundle.outputFiles[0].text); }
    if (request.url.startsWith('/fonts/')) { const file = 'public' + request.url; if (fs.existsSync(file)) return response.end(fs.readFileSync(file)); }
    if (request.url.startsWith('/api/translations')) {
      const uid = request.headers['x-fixture-uid']; calls.push({ uid, method: request.method }); response.setHeader('Content-Type', 'application/json');
      if (!uid) { response.statusCode = 401; return response.end(JSON.stringify({ error: 'Sign in' })); }
      if (request.method === 'GET') return response.end(JSON.stringify({ title, segments, sourceHash: 'a'.repeat(64), draft: states.get(uid) || null, aiAvailable: uid === 'alice', aiReason: 'Gemini is available on request.' }));
      let raw = ''; for await (const chunk of request) raw += chunk; const body = JSON.parse(raw);
      assert.equal(body.expectedUid, uid);
      if (request.url.includes('action=edition')) { assert.equal(body.reviewedByFluentReader, true); return response.end(JSON.stringify({ bookId: 'platform-translation-fixture', created: true })); }
      if (request.url.includes('action=review')) { assert.equal(body.consent, true); return response.end(JSON.stringify({ review: { checkedSegmentIds: ['first', 'second'], issues: [], limitations: 'Fluent review is required.' }, model: 'fixture-gemini', cached: true, reviewedAt: Date.now() })); }
      const draft = { ...body, version: body.expectedVersion + 1, status: 'draft', language: 'Tigrinya', updatedAt: Date.now() }; states.set(uid, draft); return response.end(JSON.stringify({ draft }));
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(`<html data-app-mode="installed" data-app-theme="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body style="background:var(--app-canvas);color:var(--app-text)"><div id="root"></div><script src="/app.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.getByRole('link', { name: 'Sign in', exact: true }).waitFor(); assert.equal(calls.length, 0);
    await page.evaluate(() => window.login('reader', 'buyer')); await page.getByRole('link', { name: 'Sign in', exact: true }).waitFor(); assert.equal(calls.length, 0);
    await page.evaluate(() => window.login('alice')); await page.getByLabel('Tigrinya · paragraph 1', { exact: true }).waitFor();
    const first = page.getByLabel('Tigrinya · paragraph 1', { exact: true }), second = page.getByLabel('Tigrinya · paragraph 2', { exact: true });
    await first.fill('ዓናንሲ 3 ድስቲ ኣለዎ።'); await page.getByText(/Numeric figures differ/).waitFor();
    await first.fill('ዓናንሲ 2 ድስቲ ኣለዎ።'); await second.fill('እታ ሰበይቲ ናብ ገዝኣ ትኸይድ።');
    await page.getByRole('button', { name: 'Save draft', exact: true }).click(); await page.getByRole('status').getByText('Private draft saved.').waitFor();
    await page.getByRole('button', { name: 'Preview', exact: true }).click(); await page.getByRole('region', { name: 'Translation preview' }).getByText('ዓናንሲ 2 ድስቲ ኣለዎ።', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Close preview', exact: true }).click();
    await page.getByLabel(/Send this saved draft/).check(); await page.getByRole('button', { name: 'Review saved draft', exact: true }).click(); await page.getByText(/No publication approval has been recorded/).waitFor();
    await page.getByLabel('Tigrinya edition title', { exact: true }).fill('ዓናንሲ'); await page.getByLabel('Translator credit', { exact: true }).fill('Reviewed translator');
    assert.equal(await page.getByRole('button', { name: 'Create sale draft', exact: true }).isDisabled(), true);
    await page.getByLabel(/A fluent Tigrinya reader has checked/).check(); await page.getByRole('button', { name: 'Create sale draft', exact: true }).click();
    await page.getByRole('link', { name: 'Open sale draft', exact: true }).waitFor(); assert.equal(await page.getByRole('link', { name: 'Open sale draft', exact: true }).getAttribute('href'), '/publish?edit=platform-translation-fixture');
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => document.documentElement.dataset.appTheme = value, theme);
      for (const width of [320, 390, 844, 1280]) { await page.setViewportSize({ width, height: width === 844 ? 390 : 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${theme} editor fits ${width}px`); }
    }
    await page.evaluate(() => window.login('bob', 'both')); await page.getByLabel('Tigrinya · paragraph 1', { exact: true }).waitFor(); assert.equal(await first.inputValue(), ''); assert.ok(!(await page.textContent('body')).includes('ዓናንሲ 2 ድስቲ ኣለዎ።'));
    await page.evaluate(() => window.login('alice')); await page.getByLabel('Tigrinya · paragraph 1', { exact: true }).waitFor(); assert.equal(await first.inputValue(), 'ዓናንሲ 2 ድስቲ ኣለዎ።');
    await page.evaluate(() => window.login(null)); await page.getByRole('link', { name: 'Sign in', exact: true }).waitFor(); assert.ok(!(await page.textContent('body')).includes('ዓናንሲ 2 ድስቲ ኣለዎ።'));
    await page.evaluate(() => window.checkPricing()); await page.getByText('AfroNarra estimated proceeds', { exact: true }).waitFor();
    const proceeds = page.locator('dl > div').filter({ hasText: 'AfroNarra estimated proceeds' }); assert.ok((await proceeds.innerText()).includes('$1.63'));
    assert.ok(!(await page.textContent('body')).includes('AfroNarra’ share (0%)'));
    assert.deepEqual(errors, []); console.log('PASS author-only editor, live checks, private save/reload, preview, explicit AI consent, admin sale drafts, platform proceeds pricing, account isolation, logout cleanup and 320–1280px light/dark layouts.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
