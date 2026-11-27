'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Languages, Save, ShieldCheck, Sparkles, Eye } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { authenticatedGet, authenticatedPost } from '@/lib/firebase/request';
import { TRANSLATION_TITLES } from '@/lib/translations/pilot';
import { reviewTranslation, type TranslationText, type TranslationTerm } from '@/lib/translations/review';
import type { TranslationDraft, TranslationWorkspace, SavedAiReview } from '@/lib/translations/types';

const field = 'w-full rounded-xl border border-[var(--app-line,#ffffff24)] bg-[var(--app-surface,#191918)] px-3 py-3 text-[var(--app-text,#f5f2eb)] outline-none focus-visible:ring-2 focus-visible:ring-[#c5a56a]';
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--app-line,#ffffff24)] px-4 py-2 text-sm font-semibold disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#c5a56a]';

export default function TranslationStudio() {
  const uid = useAuthStore(s => s.firebaseUser?.uid), profile = useAuthStore(s => s.userProfile);
  // Remount all private editor state on account changes, including pending responses.
  if (!uid || profile?.uid !== uid || !['seller', 'both', 'admin'].includes(profile.role)) return <main className="mx-auto max-w-xl px-5 py-12"><h1 className="text-2xl font-semibold">Translation studio</h1><p className="my-4">Sign in with an author account to open your private drafts.</p><Link href="/login" className={button}>Sign in</Link></main>;
  return <AccountStudio key={uid} uid={uid} />;
}

function AccountStudio({ uid }: { uid: string }) {
  const administrator = useAuthStore(state => state.userProfile?.role === 'admin');
  const [sourceId, setSourceId] = useState(TRANSLATION_TITLES[0]?.id || '');
  const [attempt, setAttempt] = useState(0);
  const [workspace, setWorkspace] = useState<TranslationWorkspace | null>(null);
  const [targets, setTargets] = useState<TranslationText[]>([]), [glossary, setGlossary] = useState<TranslationTerm[]>([]);
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [dirty, setDirty] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [preview, setPreview] = useState(false), [consent, setConsent] = useState(false);
  const [ai, setAi] = useState<SavedAiReview | null>(null);
  const [editionTitle, setEditionTitle] = useState(''), [translatorName, setTranslatorName] = useState('');
  const [humanReviewed, setHumanReviewed] = useState(false), [editionId, setEditionId] = useState('');
  const alive = useRef(true);
  const current = () => alive.current && useAuthStore.getState().firebaseUser?.uid === uid;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    authenticatedGet<TranslationWorkspace>(`/api/translations?id=${encodeURIComponent(sourceId)}`).then(data => {
      if (!active || useAuthStore.getState().firebaseUser?.uid !== uid) return;
      setWorkspace(data);
      setTargets(data.segments.map(segment => ({ id: segment.id, text: data.draft?.targets.find(item => item.id === segment.id)?.text || '' })));
      setGlossary(data.draft?.glossary || []);
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Unable to load this story.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [sourceId, uid, attempt]);
  useEffect(() => {
    if (!dirty) return;
    const leave = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, [dirty]);
  const report = useMemo(() => workspace ? reviewTranslation(workspace.segments, targets, glossary) : null, [workspace, targets, glossary]);
  function resetEditor() {
    setWorkspace(null); setTargets([]); setGlossary([]); setError(''); setMessage(''); setAi(null); setConsent(false); setPreview(false); setLoading(true); setDirty(false);
    setEditionTitle(''); setTranslatorName(''); setHumanReviewed(false); setEditionId('');
  }
  function edited() { setDirty(true); setMessage(''); setAi(null); setConsent(false); setHumanReviewed(false); }
  async function createEdition() {
    if (!workspace?.draft || busy || dirty || !humanReviewed) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await authenticatedPost<{ bookId: string; created: boolean }>('/api/translations?action=edition', { sourceId, expectedUid: uid, expectedVersion: workspace.draft.version, title: editionTitle.trim(), translatorName: translatorName.trim(), reviewedByFluentReader: true });
      if (current()) { setEditionId(result.bookId); setMessage(result.created ? 'Private sale draft created. Review its price and details before submitting it for publication.' : 'This story already has a sale draft. Open it to continue editing.'); }
    } catch (reason) { if (current()) setError(reason instanceof Error ? reason.message : 'Unable to create an edition.'); }
    finally { if (current()) setBusy(false); }
  }
  async function save() {
    if (!workspace || busy) return;
    if (glossary.some(term => !term.source.trim() || !term.target.trim())) { setError('Fill in both words for each preferred term, or remove the empty row.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await authenticatedPost<{ draft: TranslationDraft }>('/api/translations', {
        sourceId, sourceHash: workspace.sourceHash, expectedUid: uid, expectedVersion: workspace.draft?.version || 0, targets, glossary,
      });
      if (!current()) return;
      setWorkspace({ ...workspace, draft: result.draft }); setDirty(false); setMessage('Private draft saved.');
    } catch (reason) { if (current()) setError(reason instanceof Error ? reason.message : 'Unable to save.'); }
    finally { if (current()) setBusy(false); }
  }
  async function review() {
    if (!workspace?.draft || busy || dirty || !consent) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await authenticatedPost<SavedAiReview>('/api/translations?action=review', { sourceId, expectedUid: uid, expectedVersion: workspace.draft.version, consent: true });
      if (current()) { setAi(result); setMessage(result.cached ? 'Saved Gemini review loaded without a new model request.' : 'Gemini review completed. Check its suggestions before using them.'); }
    } catch (reason) { if (current()) setError(reason instanceof Error ? reason.message : 'Unable to review.'); }
    finally { if (current()) setBusy(false); }
  }
  const sourceChanged = workspace?.draft && workspace.draft.sourceHash !== workspace.sourceHash;
  return <main className="app-page mx-auto max-w-6xl px-5 py-8 pb-32 sm:px-8">
    <Link href="/dashboard" className="inline-flex min-h-11 items-center text-sm text-[var(--app-muted,#b4b1a9)]">← Author studio</Link>
    <div className="mb-7 mt-3 flex items-start gap-3"><Languages className="mt-1 shrink-0 text-[#c5a56a]" size={30} /><div><p className="text-xs font-semibold uppercase tracking-widest text-[#c5a56a]">English → Tigrinya · Pilot</p><h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Translation studio</h1><p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--app-muted,#b4b1a9)]">Write or paste a translation alongside its original. Free checks flag possible problems as you work. A fluent Tigrinya reviewer still needs to check the meaning before publication.</p></div></div>
    <label htmlFor="translation-story" className="mb-2 block text-sm font-medium">Story</label>
    <select id="translation-story" disabled={busy} value={sourceId} onChange={event => {
      if (!dirty || window.confirm('Switch stories and discard unsaved changes? Save your draft first to keep them.')) { resetEditor(); setSourceId(event.target.value); }
    }} className={`${field} max-w-xl`}>{TRANSLATION_TITLES.map(title => <option key={title.id} value={title.id}>{title.title}</option>)}</select>
    {loading && <p role="status" className="py-8">Loading your private workspace…</p>}
    {error && <div role="alert" className="my-5 rounded-xl border border-red-400/40 p-4"><p>{error}</p><button type="button" disabled={busy} onClick={() => { if (!dirty || window.confirm('Reload this story and discard unsaved changes? Copy any text you want to keep first.')) { resetEditor(); setAttempt(value => value + 1); } }} className={`${button} mt-3`}>Reload draft</button></div>}
    {message && <p role="status" className="my-4 text-sm text-[var(--app-text,#f5f2eb)]">{message}</p>}
    {workspace && report && <>
      <div className="mt-6 rounded-2xl border border-[var(--app-line,#ffffff24)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4"><div><h2 className="flex items-center gap-2 font-semibold"><ShieldCheck size={19} /> Private draft</h2><p className="mt-2 text-sm text-[var(--app-muted,#b4b1a9)]">{report.filled}/{report.total} paragraphs filled · {report.blockers} incomplete or damaged · {report.warnings} warnings</p><p className="mt-1 text-xs text-[var(--app-muted,#b4b1a9)]">Coverage measures completion. It does not measure translation accuracy.</p></div><div className="flex flex-wrap gap-2"><button type="button" onClick={() => setPreview(value => !value)} aria-expanded={preview} className={button}><Eye size={16} />{preview ? 'Close preview' : 'Preview'}</button><button type="button" disabled={busy || !!sourceChanged} onClick={save} className={`${button} bg-[#c5a56a] !text-[#17130c]`}><Save size={16} />{busy ? 'Working…' : 'Save draft'}</button></div></div>
        {dirty && <p className="mt-3 text-sm">Unsaved changes</p>}
        {sourceChanged && <p role="alert" className="mt-3 text-sm">The original changed since this draft was saved. Copy your translation before reloading; it needs to be reconciled with the new source.</p>}
      </div>
      <div className="mt-5 rounded-xl border border-[var(--app-line,#ffffff24)] p-4 text-xs leading-relaxed text-[var(--app-muted,#b4b1a9)]"><p>{workspace.title.attribution}</p><p className="mt-2"><a href={workspace.title.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">Original story</a> · <a href={workspace.title.licenseUrl} target="_blank" rel="noopener noreferrer" className="underline">{workspace.title.license}</a>. The original stays free. This text-only preview does not duplicate its artwork.</p></div>
      <details className="my-6 rounded-xl border border-[var(--app-line,#ffffff24)] p-4"><summary className="min-h-8 cursor-pointer text-sm font-semibold">Preferred names &amp; terms ({glossary.length}/20)</summary><p className="my-3 text-xs text-[var(--app-muted,#b4b1a9)]">Optional wording reminders. Inflected names can trigger a warning even when correct.</p><fieldset disabled={busy} className="space-y-3">{glossary.map((term, index) => <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"><input aria-label={`English term ${index + 1}`} value={term.source} maxLength={100} placeholder="English name or term" className={field} onChange={event => { setGlossary(glossary.map((item, i) => i === index ? { ...item, source: event.target.value } : item)); edited(); }} /><input aria-label={`Tigrinya term ${index + 1}`} lang="ti" value={term.target} maxLength={100} placeholder="Preferred Tigrinya wording" className={field} onChange={event => { setGlossary(glossary.map((item, i) => i === index ? { ...item, target: event.target.value } : item)); edited(); }} /><button type="button" className={button} onClick={() => { setGlossary(glossary.filter((_, i) => i !== index)); edited(); }}>Remove</button></div>)}<button type="button" className={button} disabled={glossary.length >= 20} onClick={() => { setGlossary([...glossary, { source: '', target: '' }]); edited(); }}>Add term</button></fieldset></details>
      {preview ? <section aria-label="Translation preview" className="mx-auto my-8 max-w-2xl rounded-2xl border border-[var(--app-line,#ffffff24)] p-6"><p className="text-sm text-[var(--app-muted,#b4b1a9)]">Unpublished translation preview</p><h2 className="mb-6 mt-2 text-2xl font-semibold">{workspace.title.title}</h2>{targets.map(target => <p key={target.id} lang="ti" className="my-5 whitespace-pre-wrap break-words text-lg leading-loose">{target.text || '…'}</p>)}</section>
        : <fieldset disabled={busy} className="space-y-6">{workspace.segments.map((segment, index) => {
          const issues = report.issues.filter(issue => issue.segmentId === segment.id);
          return <section key={segment.id} className="rounded-2xl border border-[var(--app-line,#ffffff24)] p-4 sm:p-5"><h2 className="mb-4 text-xs font-semibold uppercase tracking-wider text-[var(--app-muted,#b4b1a9)]">{segment.title}</h2><div className="grid gap-5 md:grid-cols-2"><div><p className="mb-2 text-xs text-[var(--app-muted,#b4b1a9)]">English original</p><p lang="en" className="whitespace-pre-wrap break-words text-base leading-loose">{segment.text}</p></div><div><label htmlFor={`target-${segment.id}`} className="mb-2 block text-xs text-[var(--app-muted,#b4b1a9)]">Tigrinya · paragraph {index + 1}</label><textarea id={`target-${segment.id}`} lang="ti" dir="ltr" rows={5} maxLength={4000} value={targets[index]?.text || ''} className={`${field} resize-y text-base leading-loose`} onChange={event => { setTargets(targets.map(item => item.id === segment.id ? { ...item, text: event.target.value } : item)); edited(); }} />{issues.length > 0 && <ul className="mt-2 space-y-2 text-xs leading-relaxed text-[var(--app-muted,#b4b1a9)]">{issues.map((issue, i) => <li key={i}>{issue.severity === 'blocker' ? 'Needs attention: ' : 'Check: '}{issue.message}</li>)}</ul>}</div></div></section>;
        })}</fieldset>}
      {administrator && <section aria-labelledby="translation-sale-title" className="mt-8 rounded-2xl border border-[var(--app-line,#ffffff24)] p-5"><h2 id="translation-sale-title" className="text-lg font-semibold">Sell this platform translation</h2><p className="mt-3 text-sm leading-relaxed text-[var(--app-muted,#b4b1a9)]">Revenue goes to AfroNarra’s existing Stripe account after payment fees. The original stays free. This creates a private book draft; you choose the final price and submit it separately for publication.</p><fieldset disabled={busy} className="mt-4 space-y-4"><label className="block text-sm">Tigrinya edition title<input value={editionTitle} onChange={event => setEditionTitle(event.target.value)} maxLength={200} lang="ti" className={`${field} mt-2`} /></label><label className="block text-sm">Translator credit<input value={translatorName} onChange={event => setTranslatorName(event.target.value)} maxLength={120} className={`${field} mt-2`} /></label><label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={humanReviewed} onChange={event => setHumanReviewed(event.target.checked)} /><span>A fluent Tigrinya reader has checked this saved translation, and I have confirmed the source rights and credits.</span></label><button type="button" onClick={createEdition} disabled={busy || dirty || !workspace.draft || report.blockers > 0 || !!sourceChanged || !humanReviewed || !editionTitle.trim() || !translatorName.trim()} className={button}>Create sale draft</button>{editionId && <Link href={`/publish?edit=${encodeURIComponent(editionId)}`} className={`${button} ml-2`}>Open sale draft</Link>}</fieldset><p className="mt-3 text-xs text-[var(--app-muted,#b4b1a9)]">Gemini feedback does not replace fluent review. Once created, continue editing the sale edition in the publishing workspace.</p></section>}
      <section className="mt-8 rounded-2xl border border-[var(--app-line,#ffffff24)] p-5" aria-labelledby="gemini-review-title"><h2 id="gemini-review-title" className="flex items-center gap-2 text-lg font-semibold"><Sparkles size={20} className="text-[#c5a56a]" /> Optional Gemini review</h2><p className="mt-3 text-sm text-[var(--app-muted,#b4b1a9)]">{workspace.aiReason}</p>
        {workspace.aiAvailable && <><p className="mt-3 text-sm leading-relaxed text-[var(--app-muted,#b4b1a9)]">Only the saved English text, your translation and glossary are sent to Google. Reviews are cached for unchanged drafts. This pilot reserves up to $0.10 per review, with $0.25 daily and $5 monthly limits. Actual API charges are usually lower; a failed request can still consume budget.</p><label className="my-4 flex items-start gap-3 text-sm"><input type="checkbox" checked={consent} disabled={busy} onChange={event => setConsent(event.target.checked)} className="mt-1" /><span>Send this saved draft to Gemini for an advisory review. I understand it can miss or invent errors.</span></label><button type="button" onClick={review} disabled={busy || dirty || !workspace.draft || report.blockers > 0 || !consent || !!sourceChanged} className={button}><Sparkles size={16} />Review saved draft</button><p className="mt-2 text-xs text-[var(--app-muted,#b4b1a9)]">Fill every paragraph and save before requesting a review.</p></>}
        {ai && <div className="mt-5 space-y-4"><p className="text-sm">{ai.review.issues.length} possible issues · {ai.model}{ai.cached ? ' · Cached' : ''}</p>{ai.review.issues.map((issue, index) => <div key={index} className="rounded-xl border border-[var(--app-line,#ffffff24)] p-3"><p className="text-sm font-semibold">{workspace.segments.find(segment => segment.id === issue.segmentId)?.title} · {issue.certainty === 'uncertain' ? 'Uncertain' : 'Possible issue'}</p><p className="mt-2 whitespace-pre-wrap break-words text-sm">{issue.concern}</p>{issue.suggestion && <p className="mt-2 whitespace-pre-wrap break-words text-sm">Suggestion: {issue.suggestion}</p>}</div>)}<p className="whitespace-pre-wrap text-sm text-[var(--app-muted,#b4b1a9)]">{ai.review.limitations}</p><p className="text-sm font-medium">No publication approval has been recorded. Have a fluent Tigrinya reader review this draft.</p></div>}
      </section>
    </>}
  </main>;
}
