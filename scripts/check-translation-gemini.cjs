// Explicit operator check. Not part of the normal build or any public route.
// Use a server environment with production settings; never print secret values.
const { build } = require('esbuild');
const vm = require('node:vm');
const path = require('node:path');
const { createRequire } = require('node:module');

let stage = 'bundle';
async function main() {
  const bundle = await build({
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    stdin: { resolveDir: process.cwd(), loader: 'ts', contents: "export {geminiAvailability,geminiRequest,geminiReservation,parseGeminiReview,GEMINI_MODEL,TRANSLATION_BUDGET} from './lib/server/translationGemini'; export {getAdminDb} from './lib/firebase/admin';" },
    plugins: [{ name: 'server-only', setup(builder) {
      builder.onResolve({ filter: /^server-only$/ }, () => ({ path: 'stub', namespace: 'stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export {};' }));
    } }],
  });
  const loaded = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, {
    module: loaded, exports: loaded.exports, require: createRequire(path.resolve('package.json')),
    process, console, Buffer, fetch, AbortSignal,
  });
  const { geminiAvailability, geminiRequest, geminiReservation, parseGeminiReview, GEMINI_MODEL, TRANSLATION_BUDGET, getAdminDb } = loaded.exports;
  stage = 'settings';
  // Only checks feature availability; no account is created or impersonated.
  if (!geminiAvailability({ role: 'admin' }).aiAvailable) throw Error('Configuration is incomplete');
  const segments = [{ id: 'connection-check', title: 'Synthetic connection test', text: 'The child has two books.' }];
  const draft = { glossary: [], targets: [{ id: segments[0].id, text: 'እቲ ቆልዓ ክልተ መጻሕፍቲ ኣለዎ።' }] };
  const body = geminiRequest(segments, draft), reservation = geminiReservation(body);
  if (reservation > TRANSLATION_BUDGET.request) throw Error('Test exceeds request limit');
  stage = 'budget';
  const db = await getAdminDb();
  if (db.projectId !== 'campusconnect-fecb1') throw Error('Unexpected Firebase project');
  const date = new Date().toISOString();
  const day = db.doc('translationUsage/day-' + date.slice(0, 10));
  const month = db.doc('translationUsage/month-' + date.slice(0, 7));
  await db.runTransaction(async tx => {
    const [daily, monthly] = await Promise.all([tx.get(day), tx.get(month)]);
    const d = Number(daily.data()?.reserved || 0), m = Number(monthly.data()?.reserved || 0);
    if (d + reservation > TRANSLATION_BUDGET.daily || m + reservation > TRANSLATION_BUDGET.monthly) throw Error('Review budget reached');
    tx.set(day, { reserved: d + reservation });
    tx.set(month, { reserved: m + reservation });
  });
  stage = 'google';
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.TRANSLATION_GEMINI_API_KEY },
    body: JSON.stringify(body), signal: AbortSignal.timeout(45000),
  });
  const result = await response.json();
  if (!response.ok) {
    const status = /^[A-Z_]+$/.test(result.error?.status || '') ? result.error.status : 'UNKNOWN';
    console.error(JSON.stringify({ connection: 'rejected', httpStatus: response.status, providerStatus: status, model: GEMINI_MODEL, reservationUsd: reservation / 1000000 }));
    process.exitCode = 2;
    return;
  }
  stage = 'response';
  const review = parseGeminiReview(result, segments.map(item => item.id));
  const usage = result.usageMetadata || {};
  const input = Number(usage.promptTokenCount || 0);
  const output = Number(usage.candidatesTokenCount || 0) + Number(usage.thoughtsTokenCount || 0);
  console.log(JSON.stringify({ connection: 'verified', model: GEMINI_MODEL,
    checkedParagraphs: review.checkedSegmentIds.length, reportedConcerns: review.issues.length,
    reservationUsd: reservation / 1000000, usage: { inputTokens: input, outputAndThinkingTokens: output },
    estimatedApiCostUsd: Math.round(input * .3 + output * 2.5) / 1000000,
    realAuthorDraftsSent: false, secretsLogged: false,
  }));
}
main().catch(error => {
  console.error(JSON.stringify({ connection: 'not-completed', stage, errorType: error?.name || 'Unknown',
    settings: { keyPresent: !!process.env.TRANSLATION_GEMINI_API_KEY, enabled: process.env.TRANSLATION_AI_ENABLED === 'true', paidAcknowledged: process.env.TRANSLATION_GEMINI_PAID_TIER === 'true' },
  }));
  process.exitCode = 1;
});
