const { test } = require('node:test'), assert = require('node:assert/strict');
const { build } = require('esbuild'), vm = require('node:vm'), path = require('node:path'), { createRequire } = require('node:module');

async function fixture() {
  const timers = new Map(), events = []; let nextTimer = 0, fetchCalls = 0;
  const state = { fetch: async () => new Response(JSON.stringify({ saved: true })) };
  const bundle = await build({ bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', stdin: { resolveDir: process.cwd(), loader: 'ts', contents: "export {authenticatedPost} from './lib/firebase/request';export {appFetch,CONNECTION_FAILED} from './lib/network';export {reconcileTranslationSection,TRANSLATION_AI_REQUEST_TIMEOUT_MS} from './lib/translations/recovery';" }, plugins: [{ name: 'fixtures', setup(builder) {
    builder.onResolve({ filter: /^\.\/config$/ }, args => args.importer.replace(/\\/g, '/').endsWith('firebase/request.ts') ? { path: 'auth', namespace: 'fixture' } : undefined);
    builder.onResolve({ filter: /^@\/lib\/auth\/tabAccount$/ }, () => ({ path: 'tab', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ loader: 'js', contents: path === 'auth' ? 'export const auth={currentUser:{getIdToken:async()=>"fixture-token"}};' : 'export const isSeparateAccount=()=>false;' }));
  } }] });
  const loaded = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, { module: loaded, exports: loaded.exports, require: createRequire(path.resolve('package.json')), process, console, Buffer, AbortController, Event, URL, Request,
    window: { dispatchEvent: event => events.push(event.type) },
    setTimeout: (callback, milliseconds) => { const id = ++nextTimer; timers.set(id, { callback, milliseconds }); return id; }, clearTimeout: id => timers.delete(id),
    fetch: (...args) => { fetchCalls++; return state.fetch(...args); },
  });
  return { api: loaded.exports, timers, events, state, calls: () => fetchCalls };
}

test('AI requests can outlast 20 seconds while ordinary requests keep their original deadline', async () => {
  const f = await fixture(); let finish;
  f.state.fetch = async () => new Promise(resolve => { finish = resolve; });
  const ai = f.api.authenticatedPost('/api/admin/translations', { action: 'generate' }, { timeoutMs: f.api.TRANSLATION_AI_REQUEST_TIMEOUT_MS });
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  assert.equal([...f.timers.values()][0].milliseconds, 75000);
  finish(new Response(JSON.stringify({ cursor: 1 }))); assert.equal((await ai).cursor, 1); assert.equal(f.calls(), 1); assert.equal(f.timers.size, 0);
  finish = null;
  const ordinary = f.api.authenticatedPost('/api/stripe/create-payment-intent', {});
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  assert.equal([...f.timers.values()][0].milliseconds, 20000);
  finish(new Response(JSON.stringify({ id: 'fixture' }))); await ordinary; assert.equal(f.calls(), 2);
});

test('request deadlines never replay a POST or falsely announce loss of connectivity', async () => {
  const f = await fixture();
  f.state.fetch = async (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('Deadline'), { name: 'AbortError' }))));
  const request = f.api.authenticatedPost('/api/admin/translations', { action: 'generate' }, { timeoutMs: 75000 });
  while (!f.timers.size) await new Promise(resolve => setImmediate(resolve));
  [...f.timers.values()][0].callback(); await assert.rejects(request, { name: 'AbortError' });
  assert.equal(f.calls(), 1); assert.equal(f.events.length, 0);
  f.state.fetch = async () => { throw new TypeError('Network disconnected'); };
  await assert.rejects(f.api.authenticatedPost('/api/admin/translations', {}));
  assert.equal(f.events.at(-1), f.api.CONNECTION_FAILED);
});

test('an interrupted non-JSON response is explained without replaying the mutation', async () => {
  const f = await fixture(); f.state.fetch = async () => new Response('Gateway timeout', { status: 504 });
  await assert.rejects(f.api.authenticatedPost('/api/admin/translations', {}), /server took too long.*saved progress/i); assert.equal(f.calls(), 1);
});

test('recovery reads a running section until committed, and never generates text itself', async () => {
  const f = await fixture(); let clock = 0, reads = 0;
  const result = await f.api.reconcileTranslationSection({ expectedCursor: 3, read: async () => ({ project: { cursor: ++reads < 3 ? 3 : 4, leaseUntil: 10000 } }), shouldRead: () => true, shouldWait: () => true, now: () => clock, delay: async milliseconds => { clock += milliseconds; } });
  assert.equal(result.advanced, true); assert.equal(result.state.project.cursor, 4); assert.equal(reads, 3); assert.equal(f.calls(), 0);
  const idle = await f.api.reconcileTranslationSection({ expectedCursor: 4, read: async () => ({ project: { cursor: 4, leaseUntil: 0 } }), shouldRead: () => true, shouldWait: () => true });
  assert.equal(idle.advanced, false); assert.equal(f.calls(), 0);
});

test('recovery respects Pause, account changes and its bounded wait', async () => {
  const f = await fixture(); let clock = 0, reads = 0;
  const result = await f.api.reconcileTranslationSection({ expectedCursor: 0, read: async () => { reads++; return { project: { cursor: 0, leaseUntil: 10000 } }; }, shouldRead: () => true, shouldWait: () => true, now: () => clock, delay: async milliseconds => { clock += milliseconds; }, maxWaitMs: 5 });
  assert.equal(result.advanced, false); assert.equal(clock, 5); assert.equal(reads, 2);
  const paused = await f.api.reconcileTranslationSection({ expectedCursor: 0, read: async () => ({ project: { cursor: 1 } }), shouldRead: () => true, shouldWait: () => false });
  assert.equal(paused.advanced, true, 'Pause may still load the already completed section');
  const changedAccount = await f.api.reconcileTranslationSection({ expectedCursor: 0, read: async () => { throw Error('Must not read another account'); }, shouldRead: () => false, shouldWait: () => true }); assert.equal(changedAccount, null);
});
