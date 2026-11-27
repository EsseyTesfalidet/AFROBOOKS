import 'server-only';
import { createHash } from 'node:crypto';
import { Parser } from 'htmlparser2';
import { getAdminDb } from '@/lib/firebase/admin';
import { TRANSLATION_TITLES } from '@/lib/translations/pilot';
import { reviewTranslation, type TranslationSegment } from '@/lib/translations/review';
import { draftInput } from '@/lib/translations/validation';
import type { TranslationDraft } from '@/lib/translations/types';
import type { AuthenticatedRequestUser } from './auth';
import { freeLibraryContent } from './freeLibrary';
import { WatchError } from './watchErrors';
import type { z } from 'zod';

export function translationAuthor(actor: AuthenticatedRequestUser) {
  if (!['seller', 'both', 'admin'].includes(actor.role)) throw new WatchError(403, 'An author account is required.');
}
export function translationAccount(actor: AuthenticatedRequestUser, expectedUid: string) {
  if (actor.uid !== expectedUid) throw new WatchError(409, 'Your account changed. Reopen this draft before continuing.');
}

export async function translationSource(id: string) {
  const title = TRANSLATION_TITLES.find(item => item.id === id);
  if (!title) throw new WatchError(404, 'This story is not available in the translation pilot.');
  const content = await freeLibraryContent(id, null);
  if (!content) throw new WatchError(404, 'The source is unavailable.');
  const segments: TranslationSegment[] = [];
  for (const chapter of content.chapters) {
    let paragraph = '', active = false, number = 0;
    const parser = new Parser({
      onopentag(name) { if (name === 'p') { paragraph = ''; active = true; } if (name === 'br' && active) paragraph += '\n'; },
      ontext(text) { if (active) paragraph += text; },
      onclosetag(name) {
        if (name !== 'p' || !active) return;
        active = false;
        const text = paragraph.trim();
        if (text) segments.push({ id: `${chapter.id}-p${++number}`, title: `${chapter.title} · ${number}`, text });
      },
    }, { decodeEntities: true });
    parser.write(chapter.content); parser.end();
  }
  if (!segments.length || segments.length > 100 || segments.some(item => item.text.length > 4000)) throw new WatchError(422, 'This source needs preparation before it can be translated.');
  const sourceHash = createHash('sha256').update(JSON.stringify({ title, segments })).digest('hex');
  return { title, segments, sourceHash };
}

export async function translationDraft(uid: string, sourceId: string) {
  const db = await getAdminDb();
  const snap = await db.doc(`translationDrafts/${uid}/drafts/${sourceId}`).get();
  return snap.exists ? snap.data() as TranslationDraft : null;
}

export async function saveTranslationDraft(actor: AuthenticatedRequestUser, input: z.infer<typeof draftInput>) {
  translationAccount(actor, input.expectedUid);
  const source = await translationSource(input.sourceId);
  if (source.sourceHash !== input.sourceHash) throw new WatchError(409, 'The original story changed. Reload it before saving.');
  const ids = new Set(source.segments.map(item => item.id));
  if (new Set(input.targets.map(item => item.id)).size !== input.targets.length || input.targets.some(item => !ids.has(item.id))) throw new WatchError(400, 'Each draft paragraph must match one source paragraph.');
  const targets = source.segments.map(item => ({ id: item.id, text: input.targets.find(target => target.id === item.id)?.text || '' }));
  const report = reviewTranslation(source.segments, targets, input.glossary);
  const db = await getAdminDb(), ref = db.doc(`translationDrafts/${actor.uid}/drafts/${input.sourceId}`);
  return db.runTransaction(async tx => {
    const old = (await tx.get(ref)).data() as TranslationDraft | undefined;
    if ((old?.version || 0) !== input.expectedVersion) throw new WatchError(409, 'This draft was saved elsewhere. Reload it before saving again.');
    const draft: TranslationDraft = { sourceId: input.sourceId, sourceHash: source.sourceHash, language: 'Tigrinya', version: input.expectedVersion + 1,
      targets, glossary: input.glossary, updatedAt: Date.now(), report, status: 'draft' };
    tx.set(ref, draft);
    return draft;
  });
}
