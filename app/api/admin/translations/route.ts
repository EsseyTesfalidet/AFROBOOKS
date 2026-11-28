import type { NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { watchActor, watchBody, watchJson } from '@/lib/server/watchHttp';
import { watchRateLimit } from '@/lib/server/watch';
import { WatchError } from '@/lib/server/watchErrors';
import { adminTranslationWorkspace, adminTranslationAction, adminTranslationChapter, translationContext, translationAdministrator, generateAdminTranslation, saveAdminChapter, reviewAdminChapter, publishAdminTranslation, saveAdminTranslationDetails, savedAdminTranslations } from '@/lib/server/adminTranslations';
import { generateAdminCover, researchTranslationPrice, adminCoverPreview } from '@/lib/server/adminTranslationAssets';
import { adminTranslationSamples, generateAdminTranslationSample } from '@/lib/server/adminTranslationSamples';
import { readAdminTranslationBudget, saveAdminTranslationBudget, translationBudgetUpdate } from '@/lib/server/translationBudget';
import { deleteTranslationDraft, deleteTranslationDraftInput } from '@/lib/server/deleteTranslationDraft';

export const runtime = 'nodejs';
export const maxDuration = 60;
const country = (request: NextRequest) => request.headers.get('x-vercel-ip-country');
function failure(error: unknown) {
  if (error instanceof WatchError) return watchJson({ error: error.message }, error.status);
  if (error instanceof ZodError) return watchJson({ error: 'Check the translation details and try again.' }, 400);
  if (error instanceof Error && error.message === 'Unauthorized') return watchJson({ error: 'Please sign in to continue.' }, 401);
  console.error('Admin translation request failed', error instanceof Error ? error.name : 'Unknown');
  return watchJson({ error: 'The translation could not be updated. Saved work is safe; try again.' }, 500);
}
export async function GET(request: NextRequest) {
  try {
    const actor = await watchActor(request); translationAdministrator(actor); await watchRateLimit(actor, 'admin-translation-read', 120);
    const params = request.nextUrl.searchParams;
    if (params.get('view') === 'budget') return watchJson(await readAdminTranslationBudget(actor));
    if (params.get('view') === 'projects') return watchJson(await savedAdminTranslations(actor));
    const context = await translationContext(actor, { sourceId: params.get('sourceId') || '', language: params.get('language') || 'ti', modelId: params.get('modelId') || undefined }, country(request));
    if (params.get('view') === 'samples') { const part = Number(params.get('part') || '0'); if (!Number.isSafeInteger(part) || part < 0) throw new WatchError(400, 'Choose a sample section.'); return watchJson(await adminTranslationSamples(context, actor, part)); }
    if (params.get('view') === 'cover') return watchJson(await adminCoverPreview(context));
    if (params.has('chapter')) { const chapter = Number(params.get('chapter')); if (!Number.isSafeInteger(chapter) || chapter < 0) throw new WatchError(400, 'Choose a chapter.'); return watchJson(await adminTranslationChapter(context, chapter)); }
    return watchJson(await adminTranslationWorkspace(context, actor));
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  try {
    const actor = await watchActor(request); translationAdministrator(actor); await watchRateLimit(actor, 'admin-translation-write', 60);
    const body = await watchBody(request, 800000);
    if (body && typeof body === 'object' && body.action === 'budget') return watchJson(await saveAdminTranslationBudget(actor, translationBudgetUpdate.parse(body)));
    if (body && typeof body === 'object' && body.action === 'delete') return watchJson(await deleteTranslationDraft(actor, deleteTranslationDraftInput.parse(body)));
    const input = adminTranslationAction.parse(body);
    if (input.expectedUid !== actor.uid) throw new WatchError(409, 'Your account changed. Reopen this translation.');
    const context = await translationContext(actor, input, country(request));
    if (input.expectedDraftEpoch !== context.draftEpoch) throw new WatchError(409, 'This draft was deleted or replaced. Reload saved translations before continuing.');
    switch (input.action) {
      case 'sample': return watchJson(await generateAdminTranslationSample(context, actor, input.part));
      case 'generate': return watchJson(await generateAdminTranslation(context, actor, input.expectedCursor));
      case 'save': await saveAdminChapter(context, input); return watchJson({ saved: true });
      case 'review': await reviewAdminChapter(context, input); return watchJson({ reviewed: true });
      case 'cover': return watchJson(await generateAdminCover(context, actor, input.regenerate));
      case 'price': return watchJson(await researchTranslationPrice(context));
      case 'details': await saveAdminTranslationDetails(context, input); return watchJson({ saved: true });
      case 'publish': return watchJson(await publishAdminTranslation(context, actor, input));
    }
  } catch (error) { return failure(error); }
}
