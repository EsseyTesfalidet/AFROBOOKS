// Explicit operator check; never a normal build hook. Full source text stays in memory.
// --prepare-sample additionally generates ONE private draft for the sole active admin.
// --compare-models creates only a short Flash/Pro comparison, never a book edition.
const { build } = require('esbuild'), vm = require('node:vm'), path = require('node:path'), { createRequire } = require('node:module');
require('@next/env').loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
let stage = 'bundle';
async function main() {
  const bundle = await build({ bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `
    export {FREE_TITLES} from './lib/free/catalog';
    export {getAdminDb,getAdminAuth} from './lib/firebase/admin';
    export {adminTranslationSource} from './lib/server/adminTranslationSource';
    export {translationContext,generateAdminTranslation,adminTranslationWorkspace} from './lib/server/adminTranslations';
    export {generateAdminCover,researchTranslationPrice,adminCoverPreview} from './lib/server/adminTranslationAssets';
    export {generateAdminTranslationSample,adminTranslationSamples} from './lib/server/adminTranslationSamples';
  ` }, plugins: [{ name: 'server-only', setup(builder) { builder.onResolve({ filter: /^server-only$/ }, () => ({ path: 'stub', namespace: 'stub' })); builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export {};' })); } }] });
  const loaded = { exports: {} };
  // Firebase checks native Promise/Date instances. Execute trusted repository
  // code in this realm, just like the deployed route, rather than a separate VM.
  const evaluate = vm.runInThisContext(`(function(module,exports,require){${bundle.outputFiles[0].text}\n})`, { filename: 'admin-translation-operator-check.cjs' });
  evaluate(loaded, loaded.exports, createRequire(path.resolve('package.json')));
  const api = loaded.exports, db = await api.getAdminDb();
  if (db.projectId !== 'campusconnect-fecb1') throw Error('Unexpected project');
  if (!process.argv.includes('--prepare-sample') && !process.argv.includes('--compare-models')) {
    stage = 'source-validation';
    let maxParts = 0, maxChapters = 0, count = 0;
    for (const title of api.FREE_TITLES) { const source = await api.adminTranslationSource(title.id, 'US'); count++; maxParts = Math.max(maxParts, source.parts.length); maxChapters = Math.max(maxChapters, source.chapters.length); }
    console.log(JSON.stringify({ sourceValidation: 'passed', editions: count, maxParts, maxChapters, sourceTextWrittenToDisk: false })); return;
  }
  stage = 'sample-owner';
  const admins = await db.collection('users').where('role', '==', 'admin').limit(20).get();
  const active = admins.docs.filter(doc => !['suspended', 'banned'].includes(doc.data().status));
  if (active.length !== 1) { console.log(JSON.stringify({ sample: 'not-created', reason: 'Choose the intended administrator in the app; account ownership is ambiguous.', activeAdministrators: active.length })); return; }
  const account = await (await api.getAdminAuth()).getUser(active[0].id);
  if (account.disabled) throw Error('Administrator account disabled');
  const actor = { uid: active[0].id, role: 'admin', status: 'active', email: null };
  if (process.argv.includes('--compare-models')) {
    for (const modelId of ['gemini-3.8-flash', 'gemini-3.1-pro-preview']) {
      stage = 'compare-' + modelId;
      const comparison = await api.translationContext(actor, { sourceId: 'a-very-tall-man', language: 'ti', modelId }, 'US');
      const result = await api.generateAdminTranslationSample(comparison, actor, 0);
      console.log(JSON.stringify({ sampleComparison: 'saved', modelId, cached: result.cached, usageAndReservationsUsd: result.sample.costUsd, automatedWarnings: result.sample.warnings.length, requiresFluentReview: true, published: false }));
    }
    return;
  }
  const selection = { sourceId: 'a-very-tall-man', language: 'ti' };
  let context = await api.translationContext(actor, selection, 'US');
  // Never change an already published edition or re-review on an operator's behalf.
  if (context.project?.bookId) { console.log(JSON.stringify({ sample: 'already-published', changed: false })); return; }
  stage = 'text-generation';
  console.log(JSON.stringify({ samplePhase: stage, savedSections: context.project?.cursor || 0, totalSections: context.source.parts.length }));
  while ((context.project?.cursor || 0) < context.source.parts.length) {
    await api.generateAdminTranslation(context, actor, context.project?.cursor || 0);
    context = await api.translationContext(actor, selection, 'US');
  }
  stage = 'cover-generation'; console.log(JSON.stringify({ samplePhase: stage })); await api.generateAdminCover(context, actor);
  context = await api.translationContext(actor, selection, 'US');
  stage = 'price-research'; await api.researchTranslationPrice(context);
  context = await api.translationContext(actor, selection, 'US');
  stage = 'cover-render'; const cover = await api.adminCoverPreview(context);
  const workspace = await api.adminTranslationWorkspace(context, actor);
  console.log(JSON.stringify({ sample: 'private-draft-ready', original: context.source.title.title, targetLanguage: context.language.name, generatedSections: context.project.cursor, chapterCount: context.project.chapterCount, coverReady: !!cover.url, pricingMethod: context.project.priceResearch.method, suggestedPriceUsd: context.project.priceResearch.suggestedPrice / 100, aiUsageAndReservationsUsd: context.project.budgetUsedUsd, budgetRemainingUsd: workspace.budget.dailyRemaining, humanReviewRequired: true, published: false, chargesOrTransfersCreated: false }));
}
main().catch(error => { console.error(JSON.stringify({ check: 'not-completed', stage, errorType: error?.name || 'Unknown', status: Number.isInteger(error?.status) ? error.status : undefined, databaseCode: Number.isInteger(error?.code) ? error.code : undefined, secretsOrDraftTextLogged: false })); process.exitCode = 1; });
