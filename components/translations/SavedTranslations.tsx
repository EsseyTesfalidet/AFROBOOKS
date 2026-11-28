'use client';

import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { authenticatedGet, authenticatedPost } from '@/lib/firebase/request';
import { useAuthStore } from '@/store/authStore';
import { translationModel } from '@/lib/translations/models';
import { TRANSLATION_LANGUAGES } from '@/lib/translations/languages';
import type { SavedTranslationProject } from '@/lib/translations/adminTypes';

type Saved = { projects: SavedTranslationProject[]; pendingDeletions?: SavedTranslationProject[] };
const endpoint = '/api/admin/translations';
export default function SavedTranslations({ uid, disabled, onOpen, onDeleted, onDeleting }: {
  uid: string; disabled: boolean; onOpen: (draft: SavedTranslationProject) => void; onDeleted: (draft: SavedTranslationProject) => void; onDeleting: (deleting: boolean) => void;
}) {
  const [data, setData] = useState<Saved>({ projects: [] }), [error, setError] = useState(''), [message, setMessage] = useState(''), [deletingId, setDeletingId] = useState<string | null>(null);
  const alive = useRef(true), sequence = useRef(0);
  const current = () => alive.current && useAuthStore.getState().firebaseUser?.uid === uid;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function reload() {
    const ticket = ++sequence.current;
    const result = await authenticatedGet<Saved>(`${endpoint}?view=projects`);
    if (current() && ticket === sequence.current) setData(result);
    return result;
  }
  useEffect(() => {
    if (disabled) return;
    let active = true; const ticket = ++sequence.current;
    authenticatedGet<Saved>(`${endpoint}?view=projects`).then(result => { if (active && useAuthStore.getState().firebaseUser?.uid === uid && ticket === sequence.current) setData(result); }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Saved translations could not be loaded.'); });
    return () => { active = false; };
  }, [uid, disabled]);
  async function remove(draft: SavedTranslationProject, retry = false) {
    if (disabled || deletingId || draft.isRunning) return;
    if (!retry && !window.confirm(`Delete the ${translationModel(draft.modelId)?.name || 'translation'} draft of “${draft.title}”? This permanently removes this draft’s translation, edits, samples and temporary cover. Published editions, reader purchases and AI usage already incurred are kept.`)) return;
    setDeletingId(draft.projectId); onDeleting(true); setError(''); setMessage('');
    try {
      await authenticatedPost(endpoint, { action: 'delete', projectId: draft.projectId, expectedUid: uid, expectedVersion: draft.version, expectedDraftEpoch: draft.draftEpoch, confirmed: true }, { timeoutMs: 75000 });
      if (!current()) return;
      onDeleted(draft); setMessage('Draft deleted. Published editions and reader purchases are kept.'); await reload();
    } catch (reason) {
      if (!current()) return;
      setError(reason instanceof Error ? reason.message : 'The draft could not be deleted.');
      try { const latest = await reload(); if (current() && !latest.projects.some(item => item.projectId === draft.projectId)) onDeleted(draft); } catch { /* Keep the confirmation context available for a manual retry. */ }
    } finally { if (current()) { setDeletingId(null); onDeleting(false); } }
  }
  return <>
    {error && <p role="alert" className="translation-error">{error}</p>}
    {message && <p role="status" className="translation-notice">{message}</p>}
    {(data.projects.length > 0 || error) && <details className="translation-panel translation-saved"><summary>Your saved translations ({data.projects.length})</summary>
      <button type="button" className="translation-button" disabled={disabled || !!deletingId} onClick={() => { setError(''); void reload().catch(reason => setError(reason instanceof Error ? reason.message : 'Saved translations could not be loaded.')); }}>Reload saved translations</button>
      <div>{data.projects.map(draft => <div className="translation-saved-row" key={draft.projectId}>
        <button type="button" className="translation-saved-open" disabled={disabled || !!deletingId} onClick={() => onOpen(draft)}><span>{draft.title}</span><small>{TRANSLATION_LANGUAGES.find(item => item.code === draft.language)?.name} · {translationModel(draft.modelId)?.name} · {draft.bookId ? 'Published edition' : draft.cursor === draft.totalParts ? 'Ready for review' : `${draft.cursor}/${draft.totalParts} sections saved`}</small></button>
        <button type="button" className="translation-button translation-delete" disabled={disabled || !!deletingId || draft.isRunning} title={draft.isRunning ? 'Pause generation and wait for the current AI request to finish.' : 'Delete this private draft'} onClick={() => void remove(draft)}><Trash2 size={15} />{deletingId === draft.projectId ? 'Deleting…' : 'Delete draft'}</button>
      </div>)}</div>
    </details>}
    {!!data.pendingDeletions?.length && <section className="translation-panel"><h2>Finish draft cleanup</h2><p>These drafts are no longer active. Retry to finish removing saved files.</p>{data.pendingDeletions.map(draft => <div className="translation-saved-row" key={draft.projectId}><span>{draft.title} · {translationModel(draft.modelId)?.name}</span><button type="button" className="translation-button translation-delete" disabled={disabled || !!deletingId || draft.isRunning} onClick={() => void remove(draft, true)}>Retry cleanup</button></div>)}</section>}
  </>;
}
