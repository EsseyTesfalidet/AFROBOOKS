import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getAdminDb, getAdminBucket } from '@/lib/firebase/admin';
import type { AuthenticatedRequestUser } from './auth';
import { WatchError } from './watchErrors';

export const deleteTranslationDraftInput = z.object({ action: z.literal('delete'), projectId: z.string().regex(/^[a-f0-9]{40}$/), expectedUid: z.string().min(1).max(128),
  expectedVersion: z.number().int().nonnegative(), expectedDraftEpoch: z.number().int().nonnegative(), confirmed: z.literal(true) }).strict();

export async function deleteTranslationDraft(actor: AuthenticatedRequestUser, input: z.infer<typeof deleteTranslationDraftInput>) {
  if (actor.role !== 'admin' || !['active', 'warned'].includes(actor.status)) throw new WatchError(403, 'Administrator access is required to delete translation drafts.');
  deleteTranslationDraftInput.parse(input);
  if (input.expectedUid !== actor.uid) throw new WatchError(409, 'Your account changed. Reopen saved translations.');
  const db = await getAdminDb(), ref = db.doc(`adminTranslationProjects/${input.projectId}`), deletionId = randomUUID(), cleanupLease = randomUUID();
  const state = await db.runTransaction(async tx => {
    const snapshot = await tx.get(ref), record = snapshot.data();
    if (!record || record.ownerUid !== actor.uid) throw new WatchError(404, 'This translation draft is unavailable.');
    if (record.deletedAt) {
      if (record.deletedVersion !== input.expectedVersion || record.deletedDraftEpoch !== input.expectedDraftEpoch) throw new WatchError(409, 'The draft changed. Reload saved translations before deleting it.');
      if (record.cleanupComplete) return { id: record.deletionId as string, complete: true, lease: cleanupLease };
      if (record.cleanupLeaseUntil > Date.now()) throw new WatchError(409, 'Draft cleanup is already running. Wait for it to finish before retrying.');
      tx.update(ref, { cleanupLease, cleanupLeaseUntil: Date.now() + 120000 });
      return { id: record.deletionId as string, complete: false, lease: cleanupLease };
    }
    if (record.version !== input.expectedVersion || (record.draftEpoch || 0) !== input.expectedDraftEpoch) throw new WatchError(409, 'The draft changed. Reload saved translations before deleting it.');
    if (record.leaseUntil > Date.now() || record.assetLeaseUntil > Date.now()) throw new WatchError(409, 'Pause generation and wait for the current AI request to finish before deleting this draft.');
    const now = Date.now();
    // Leave only an identity marker. Its epoch prevents a stale editor from
    // recreating deleted text or writing into a later draft for the same book.
    tx.set(ref, { id: input.projectId, ownerUid: actor.uid, sourceId: record.sourceId, sourceHash: record.sourceHash, language: record.language,
      modelId: record.modelId || 'gemini-3.5-flash-lite', draftEpoch: input.expectedDraftEpoch + 1, version: record.version + 1,
      deletedAt: now, deletedDraftEpoch: input.expectedDraftEpoch, deletedVersion: input.expectedVersion, deletionId, cleanupComplete: false, cleanupLease, cleanupLeaseUntil: now + 120000 });
    tx.create(db.doc(`translationDraftDeletions/${deletionId}`), { projectId: input.projectId, ownerUid: actor.uid, deletedAt: now, deletedVersion: record.version,
      draftEpoch: input.expectedDraftEpoch, budgetUsedUsd: record.budgetUsedUsd || 0, publishedBookId: record.bookId || null });
    return { id: deletionId, complete: false, lease: cleanupLease };
  });
  if (state.complete) return { deleted: true, projectId: input.projectId };
  try {
    const bucket = await getAdminBucket(), prefix = `admin-translations/${actor.uid}/${input.projectId}/`;
    const [files] = await bucket.getFiles({ prefix });
    for (const file of files) { if (!file.name.startsWith(prefix)) throw Error('Unexpected draft asset'); await file.delete({ ignoreNotFound: true }); }
    await Promise.all(['parts', 'chapters', 'samples', 'requests'].map(name => db.recursiveDelete(ref.collection(name))));
    await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data();
      if (!current?.deletedAt || current.deletionId !== state.id || current.cleanupLease !== state.lease || current.ownerUid !== actor.uid) throw Error('Draft deletion changed');
      tx.update(ref, { cleanupComplete: true, cleanupFinishedAt: Date.now(), cleanupLease: null, cleanupLeaseUntil: 0 });
    });
  } catch {
    await db.runTransaction(async tx => { const current = (await tx.get(ref)).data(); if (current?.deletedAt && current.deletionId === state.id && current.cleanupLease === state.lease) tx.update(ref, { cleanupLease: null, cleanupLeaseUntil: 0 }); }).catch(() => undefined);
    throw new WatchError(503, 'The draft is no longer active, but cleanup did not finish. Retry Delete draft to finish removing its saved files.');
  }
  return { deleted: true, projectId: input.projectId };
}
