import type { NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { watchActor, watchBody, watchJson } from '@/lib/server/watchHttp';
import { watchRateLimit } from '@/lib/server/watch';
import { WatchError } from '@/lib/server/watchErrors';
import { translationAuthor, translationSource, translationDraft, saveTranslationDraft } from '@/lib/server/translationStudio';
import { geminiAvailability, reviewWithGemini } from '@/lib/server/translationGemini';
import { draftInput, aiInput, translationEditionInput } from '@/lib/translations/validation';
import { createTranslationEdition, editionRevenue } from '@/lib/server/translationEditions';

export const runtime = 'nodejs';
export const maxDuration = 60;

function failure(error: unknown) {
  if (error instanceof WatchError) return watchJson({ error: error.message }, error.status);
  if (error instanceof ZodError) return watchJson({ error: 'Check the draft fields and size, then try again.' }, 400);
  if (error instanceof Error && error.message === 'Unauthorized') return watchJson({ error: 'Please sign in to continue.' }, 401);
  console.error('Translation request failed', error instanceof Error ? error.name : 'UnknownError');
  return watchJson({ error: 'The translation workspace is temporarily unavailable. Please try again.' }, 500);
}
export async function GET(request: NextRequest) {
  try {
    const actor = await watchActor(request); translationAuthor(actor);
    await watchRateLimit(actor, 'translation-read', 30);
    const id = request.nextUrl.searchParams.get('id') || '';
    if (request.nextUrl.searchParams.get('view') === 'edition') return watchJson(await editionRevenue(actor, id));
    const source = await translationSource(id), draft = await translationDraft(actor.uid, id);
    return watchJson({ ...source, draft, ...geminiAvailability(actor) });
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  try {
    const actor = await watchActor(request); translationAuthor(actor);
    await watchRateLimit(actor, 'translation-write', 12);
    const body = await watchBody(request, 240_000);
    if (request.nextUrl.searchParams.get('action') === 'edition') return watchJson(await createTranslationEdition(actor, translationEditionInput.parse(body)));
    if (request.nextUrl.searchParams.get('action') === 'review') {
      const input = aiInput.parse(body);
      return watchJson(await reviewWithGemini(actor, input));
    }
    return watchJson({ draft: await saveTranslationDraft(actor, draftInput.parse(body)) });
  } catch (error) { return failure(error); }
}
