'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { BookOpen, Check, ImagePlus, Languages, Pause, Search, Sparkles } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { authenticatedGet, authenticatedPost } from '@/lib/firebase/request';
import { FREE_TITLES, type FreeTitle } from '@/lib/free/catalog';
import { TRANSLATION_LANGUAGES, translationTitleProblem } from '@/lib/translations/languages';
import type { AdminTranslationChapter, AdminTranslationWorkspace, TranslationSample } from '@/lib/translations/adminTypes';
import { DEFAULT_TRANSLATION_MODEL, LEGACY_TRANSLATION_MODEL, TRANSLATION_MODELS, TRANSLATION_PRICING_SOURCE, TRANSLATION_PRICING_CHECKED, translationModel, translationModelRates, type TranslationModelId } from '@/lib/translations/models';
import './translation-studio.css';
import TranslationBudgetControls from './TranslationBudgetControls';
import { reconcileTranslationSection, TRANSLATION_AI_REQUEST_TIMEOUT_MS } from '@/lib/translations/recovery';

const endpoint = '/api/admin/translations';
const money = (value: number) => `$${value.toFixed(2)}`;
const smallCost = (value: number) => `$${value.toFixed(4)}`;
type SampleResults = { sourceText: string; quotes: { modelId: TranslationModelId; reservationUsd: number }[]; samples: TranslationSample[] };
const problem = (reason: unknown) => reason instanceof Error ? ['AbortError', 'TimeoutError'].includes(reason.name) ? 'This request took too long. Saved sections are kept; reload saved progress before resuming.' : reason.message : 'This action could not be completed. Try again.';
function priceCents(text: string) {
  if (!/^\d{1,2}(?:\.\d{0,2})?$/.test(text)) return null;
  const [whole, decimal = ''] = text.split('.'); return Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
}

export default function TranslationStudio() {
  const uid = useAuthStore(state => state.firebaseUser?.uid), profile = useAuthStore(state => state.userProfile);
  if (!uid || profile?.uid !== uid || profile.role !== 'admin' || ['suspended', 'banned'].includes(profile.status)) return <main className="admin-page translation-workspace"><h1>Admin translations</h1><p>Sign in as an administrator to generate, edit and publish translated editions.</p><Link href="/login" className="translation-button">Sign in</Link></main>;
  return <TranslationPicker key={uid} uid={uid} />;
}

function TranslationPicker({ uid }: { uid: string }) {
  const [sourceId, setSourceId] = useState(FREE_TITLES[0].id), [language, setLanguage] = useState('ti');
  const [modelId, setModelId] = useState<TranslationModelId>(DEFAULT_TRANSLATION_MODEL), [samplePart, setSamplePart] = useState(0);
  const [search, setSearch] = useState(''), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false);
  const [budgetRevision, setBudgetRevision] = useState(0);
  const [saved, setSaved] = useState<{ sourceId: string; language: string; modelId?: TranslationModelId; title: string; cursor: number; totalParts: number; bookId: string | null }[]>([]);
  useEffect(() => {
    if (busy) return;
    let active = true;
    authenticatedGet<{ projects: typeof saved }>(`${endpoint}?view=projects`).then(result => { if (active && useAuthStore.getState().firebaseUser?.uid === uid) setSaved(result.projects); }).catch(() => undefined);
    return () => { active = false; };
  }, [uid, busy]);
  const source = FREE_TITLES.find(title => title.id === sourceId)!;
  const filtered = FREE_TITLES.filter(title => [title.title, title.author, title.category].join(' ').toLowerCase().includes(search.toLowerCase()));
  function changeSelection(next: () => void, keepSample = false) {
    if (dirty && !window.confirm('Discard unsaved edits and switch books? Save your changes first to keep them.')) return;
    setDirty(false); if (!keepSample) setSamplePart(0); next();
  }
  return <main className="admin-page translation-workspace">
    <header className="translation-heading"><span><Languages size={26} /> Admin translations</span><h1>Give a free book a new language.</h1><p>Gemini drafts the whole book and cover. You edit, review and publish an affordable translated edition. The original stays free.</p></header>
    <ol className="translation-steps" aria-label="Translation workflow"><li><span>1</span> Choose a free book</li><li><span>2</span> Generate with Gemini</li><li><span>3</span> Edit &amp; review</li><li><span>4</span> Price &amp; publish</li></ol>
    <TranslationBudgetControls uid={uid} onSaved={() => setBudgetRevision(value => value + 1)} />
    {saved.length > 0 && <details className="translation-panel translation-saved"><summary>Your saved translations ({saved.length})</summary><div>{saved.map((item, i) => <button type="button" key={`${item.sourceId}:${item.language}:${i}`} disabled={busy} onClick={() => changeSelection(() => { setSourceId(item.sourceId); setLanguage(item.language); setModelId(item.modelId || LEGACY_TRANSLATION_MODEL); })}><span>{item.title}</span><small>{TRANSLATION_LANGUAGES.find(value => value.code === item.language)?.name} · {translationModel(item.modelId || LEGACY_TRANSLATION_MODEL)?.name} · {item.bookId ? 'Published edition' : item.cursor === item.totalParts ? 'Ready for review' : `${item.cursor}/${item.totalParts} sections saved`}</small></button>)}</div></details>}
    <section className="translation-panel translation-picker" aria-labelledby="translation-original">
      <div><h2 id="translation-original">Start from your free collection</h2><p>{FREE_TITLES.length} original editions. The translated edition is a separate book for readers to buy once.</p></div>
      <label className="translation-search"><Search size={17} /><span className="sr-only">Find a free book</span><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Find a title or author…" /></label>
      <label>Free book<select disabled={busy} value={sourceId} onChange={event => changeSelection(() => { const next = FREE_TITLES.find(title => title.id === event.target.value)!; setSourceId(next.id); if (TRANSLATION_LANGUAGES.find(item => item.code === language)?.name === next.language) setLanguage(next.language === 'Tigrinya' ? 'en' : 'ti'); })}>{[...new Set([source, ...filtered])].map(title => <option key={title.id} value={title.id}>{title.title} — {title.author}</option>)}</select></label>
      <label>Translate into<select disabled={busy} value={language} onChange={event => changeSelection(() => setLanguage(event.target.value))}>{TRANSLATION_LANGUAGES.filter(item => item.name !== source.language).map(item => <option key={item.code} value={item.code}>{item.name} · {item.nativeName}</option>)}</select></label>
      <p className="translation-original"><BookOpen size={16} />{source.language} original · {source.license}{source.regions.length > 0 ? ' · Territory restrictions apply' : ''}<a href={source.sourceUrl} target="_blank" rel="noopener noreferrer">View source</a></p>
    </section>
    <section className="translation-panel translation-model-choice"><label>Translation model<select disabled={busy} value={modelId} onChange={event => changeSelection(() => setModelId(event.target.value as TranslationModelId), true)}>{TRANSLATION_MODELS.map(model => <option key={model.id} value={model.id}>{model.name} · {model.tier}</option>)}</select></label><p>{translationModel(modelId)?.description} Each model has its own saved draft. Choose a saved translation to reopen earlier work.</p></section>
    <BookTranslation key={`${uid}:${sourceId}:${language}:${modelId}`} uid={uid} source={source} language={language} modelId={modelId} samplePart={samplePart} budgetRevision={budgetRevision} onSamplePart={setSamplePart} onBusy={setBusy} onDirty={setDirty} />
  </main>;
}

function BookTranslation({ uid, source, language, modelId, samplePart, budgetRevision, onSamplePart, onBusy, onDirty }: { uid: string; source: FreeTitle; language: string; modelId: TranslationModelId; samplePart: number; budgetRevision: number; onSamplePart: (part: number) => void; onBusy: (busy: boolean) => void; onDirty: (dirty: boolean) => void }) {
  const [workspace, setWorkspace] = useState<AdminTranslationWorkspace | null>(null), [loading, setLoading] = useState(true);
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState('');
  const [chapter, setChapter] = useState(0), [chapterDirty, setChapterDirty] = useState(false);
  const [title, setTitle] = useState(''), [credit, setCredit] = useState('AfroNarra editorial team'), [price, setPrice] = useState('');
  const [detailsDirty, setDetailsDirty] = useState(false), [rights, setRights] = useState(false), [rightsEvidence, setRightsEvidence] = useState('');
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [samples, setSamples] = useState<SampleResults | null>(null), [sampleError, setSampleError] = useState('');
  const alive = useRef(true), running = useRef(false), metadataEdited = useRef(false);
  const query = `sourceId=${encodeURIComponent(source.id)}&language=${encodeURIComponent(language)}&modelId=${encodeURIComponent(modelId)}`;
  const current = () => alive.current && useAuthStore.getState().firebaseUser?.uid === uid;
  useEffect(() => { alive.current = true; return () => { alive.current = false; running.current = false; }; }, []);
  useEffect(() => { onBusy(!!busy); return () => onBusy(false); }, [busy, onBusy]);
  useEffect(() => { onDirty(detailsDirty || chapterDirty); return () => onDirty(false); }, [detailsDirty, chapterDirty, onDirty]);
  function received(data: AdminTranslationWorkspace) {
    setWorkspace(previous => previous?.project && data.project && previous.project.version > data.project.version ? previous : data);
    if (!metadataEdited.current) { setTitle(data.project?.title || ''); setCredit(data.project?.editorCredit || 'AfroNarra editorial team'); setPrice(((data.project?.price ?? data.suggestedPrice) / 100).toFixed(2)); }
  }
  async function refresh() { const data = await authenticatedGet<AdminTranslationWorkspace>(`${endpoint}?${query}`); if (current()) received(data); return data; }
  useEffect(() => {
    let active = true;
    authenticatedGet<AdminTranslationWorkspace>(`${endpoint}?${query}`).then(data => { if (active && useAuthStore.getState().firebaseUser?.uid === uid) { received(data); if (budgetRevision > 0) setError(previous => previous.includes('Translation spending limit reached') ? '' : previous); } }).catch(reason => { if (active) setError(problem(reason)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // Selection changes remount the entire private workspace.
  }, [query, uid, budgetRevision]);
  const coverPath = workspace?.project?.coverPath, savedTitle = workspace?.project?.title;
  useEffect(() => {
    let active = true;
    if (!coverPath) return;
    authenticatedGet<{ url: string | null }>(`${endpoint}?${query}&view=cover`).then(data => { if (active && useAuthStore.getState().firebaseUser?.uid === uid) setCoverUrl(data.url); }).catch(() => { if (active) setCoverUrl(null); });
    return () => { active = false; };
  }, [coverPath, savedTitle, query, uid]);
  useEffect(() => {
    if (!detailsDirty && !chapterDirty) return;
    const leave = (event: BeforeUnloadEvent) => event.preventDefault(); window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, [detailsDirty, chapterDirty]);
  async function loadSamples() { const data = await authenticatedGet<SampleResults>(`${endpoint}?${query}&view=samples&part=${samplePart}`); if (current()) setSamples(data); }
  useEffect(() => {
    let active = true;
    authenticatedGet<SampleResults>(`${endpoint}?${query}&view=samples&part=${samplePart}`).then(data => { if (active && useAuthStore.getState().firebaseUser?.uid === uid) setSamples(data); }).catch(reason => { if (active) setSampleError(problem(reason)); });
    return () => { active = false; };
  }, [query, samplePart, uid]);
  async function post(action: string, values: Record<string, unknown> = {}) { return authenticatedPost<Record<string, unknown>>(endpoint, { action, sourceId: source.id, language, modelId, expectedUid: uid, ...values }, { timeoutMs: ['generate', 'sample', 'cover'].includes(action) ? TRANSLATION_AI_REQUEST_TIMEOUT_MS : undefined }); }
  async function checkSection(expectedCursor: number) {
    return reconcileTranslationSection({ expectedCursor, read: refresh, shouldRead: current, shouldWait: () => running.current,
      onWaiting: () => { if (current()) setMessage('This section is still running. Checking saved progress before continuing…'); } });
  }
  async function generateBook() {
    if (busy || !workspace?.generationAvailable) return;
    running.current = true; setBusy('generate'); setError(''); setMessage('Gemini is drafting your book. Every completed section is saved.');
    try {
      let latest = await refresh();
      while (current() && running.current && (latest.project?.cursor || 0) < latest.totalParts) {
        const expectedCursor = latest.project?.cursor || 0;
        if ((latest.project?.leaseUntil || 0) > Date.now()) {
          const checked = await checkSection(expectedCursor);
          if (!checked) return;
          latest = checked.state;
          if (checked.advanced) continue;
          if (!running.current) break;
          throw new Error('The previous section has not completed. Saved text is kept; reload progress and resume when it is ready.');
        }
        try {
          await post('generate', { expectedCursor, consent: true });
          if (!current()) return;
          latest = await refresh();
        } catch (reason) {
          if (!current()) return;
          setMessage('Checking whether the server saved this section…');
          const checked = await checkSection(expectedCursor);
          if (!checked) return;
          latest = checked.state;
          if (checked.advanced) continue;
          if (!running.current) break;
          throw reason;
        }
      }
      if (!current()) return;
      if (!running.current) { setMessage('Paused. Completed sections are saved; Resume generation continues where Gemini stopped.'); return; }
      if (!latest.project?.coverPath) { setMessage('The text is ready. Gemini is creating its cover…'); await post('cover', { consent: true, regenerate: false }); latest = await refresh(); }
      if (running.current && !latest.project?.priceResearch) { setMessage('Checking comparable ebook prices…'); await post('price'); await refresh(); }
      if (current()) setMessage('Your draft is generated. Review each chapter, adjust the edition details and publish when ready.');
    } catch (reason) { if (current()) { setError(problem(reason)); await refresh().catch(() => undefined); } }
    finally { running.current = false; if (current()) setBusy(''); }
  }
  async function operation(kind: string, work: () => Promise<unknown>, success: string) {
    if (busy) return; setBusy(kind); setError(''); setMessage('');
    try { await work(); if (current()) { await refresh(); setMessage(success); } }
    catch (reason) { if (current()) setError(problem(reason)); }
    finally { if (current()) setBusy(''); }
  }
  function metadataChanged() { metadataEdited.current = true; setDetailsDirty(true); setRights(false); }
  const project = workspace?.project, complete = !!project && project.cursor === workspace?.totalParts;
  const reviewed = project?.reviewedChapters.length || 0, readyChapters = workspace?.chapters.filter(item => (project?.cursor || 0) > item.lastPart).length || 0;
  const cents = priceCents(price), validPrice = cents !== null && cents >= (source.category === 'African stories' ? 10 : 50) && cents <= 999;
  const allGenerated = complete && !!project?.coverPath && !!project.priceResearch;
  const titleProblem = translationTitleProblem(title, language);
  const rates = translationModelRates(modelId), sampleQuote = samples?.quotes.find(quote => quote.modelId === modelId)?.reservationUsd;
  const cachedSample = samples?.samples.some(sample => sample.modelId === modelId);
  return <>
    {loading && <p role="status" className="translation-notice">Opening this translation workspace…</p>}
    {error && <div role="alert" className="translation-error">{error}<button type="button" disabled={!!busy} onClick={() => { setError(''); setLoading(true); void refresh().catch(reason => setError(problem(reason))).finally(() => setLoading(false)); }}>Reload saved progress</button></div>}
    {message && <p role="status" className="translation-notice">{message}</p>}
    {workspace && <>
      <section className="translation-panel" aria-labelledby="translation-sample-title">
        <p className="translation-kicker">Compare the wording before a whole book</p><h2 id="translation-sample-title">Test a one-page sample</h2>
        <p>Translate up to about 1,800 source characters. Switch models to compare the same sample side by side, then ask a fluent reader to judge meaning and natural phrasing.</p>
        <div className="translation-panel-heading translation-sample-controls"><label>Sample chapter<select value={samplePart} disabled={!!busy} onChange={event => { setSamples(null); setSampleError(''); onSamplePart(Number(event.target.value)); }}>{workspace.chapters.filter((item, index, all) => all.findIndex(other => other.firstPart === item.firstPart) === index).map(item => <option key={item.index} value={item.firstPart}>{item.index + 1}. {item.title}</option>)}</select></label><button type="button" className="translation-button" disabled={!!busy || !workspace.generationAvailable || sampleQuote === undefined || sampleQuote > .1} onClick={() => void operation('sample', async () => { await post('sample', { part: samplePart, consent: true }); await loadSamples(); }, 'Sample saved for comparison. It has not replaced or published a book.')}><Sparkles size={16} />{busy === 'sample' ? 'Testing model…' : cachedSample ? 'Open saved sample · no AI charge' : 'Test selected model'}</button></div>
        <p className="translation-small">{sampleQuote !== undefined ? `This test reserves up to ${smallCost(sampleQuote)}. ` : ''}A saved sample opens without another AI call. Full-book generation uses separate requests. Nothing is published by a test.</p>
        {sampleError && <p role="alert" className="translation-error">{sampleError}<button type="button" disabled={!!busy} onClick={() => { setSampleError(''); void loadSamples().catch(reason => setSampleError(problem(reason))); }}>Reload samples</button></p>}
        {samples && <details className="translation-checks"><summary>Original sample</summary><div className="translation-source-text" lang={source.language === 'Tigrinya' ? 'ti' : 'en'}>{samples.sourceText}</div></details>}
        {samples && samples.samples.length > 0 && <div className="translation-samples" role="region" aria-label="Model sample comparison">{samples.samples.map(sample => <article key={sample.modelId}><h3>{translationModel(sample.modelId)?.name}</h3><p className="translation-small">AI usage/reservation {smallCost(sample.costUsd)} · {new Date(sample.createdAt).toLocaleDateString()}</p><h4 lang={language}>{sample.title}</h4><div className="translation-source-text" lang={language}>{sample.translatedText}</div>{sample.warnings.length > 0 && <details className="translation-checks"><summary>{sample.warnings.length} checks to review</summary><ul>{sample.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}</article>)}</div>}
        <p className="translation-small">No model is automatically declared the best. Google Cloud Translation is another Tigrinya baseline to compare separately; it is not connected here.</p>
      </section>
      <section className="translation-panel" aria-labelledby="generate-book-title">
        <div className="translation-panel-heading"><div><p className="translation-kicker">Gemini does the translation</p><h2 id="generate-book-title">Generate the complete book draft</h2><p>Text, original cover artwork and a suggested launch price. Nothing is published until you review and approve it.</p></div><div className="translation-actions">{busy === 'generate' ? <button type="button" className="translation-button" onClick={() => { running.current = false; setMessage('Pausing after the current section finishes…'); }}><Pause size={16} />Pause generation</button> : <button type="button" className="translation-button translation-primary" onClick={generateBook} disabled={!!busy || !workspace.generationAvailable || allGenerated}><Sparkles size={17} />{allGenerated ? 'Draft generated' : complete ? 'Finish cover & price' : project?.cursor ? 'Resume generation' : 'Generate book draft'}</button>}</div></div>
        <progress aria-label="Book generation progress" max={workspace.totalParts} value={project?.cursor || 0} />
        {workspace.estimate && <p className="translation-small"><strong>{translationModel(modelId)?.name}</strong> · Text upper estimate {money(workspace.estimate.textUpperUsd)} for the entire book, plus a {money(workspace.estimate.coverReservationUsd)} cover reservation. Up to {smallCost(workspace.estimate.sectionUpperUsd)} per text section. Actual use is usually lower; failed calls may retain their reservation. Large books pause at the daily/monthly limit.</p>}
        <p className="translation-small">Documented rates: ${rates.input} input / ${rates.output} output per million tokens, including thinking. <a href={TRANSLATION_PRICING_SOURCE} target="_blank" rel="noopener noreferrer">Pricing checked {TRANSLATION_PRICING_CHECKED}</a>. Taxes and usage outside this tool are excluded.</p>
        <div className="translation-progress-label"><span>{readyChapters}/{workspace.chapters.length} chapters generated · {reviewed} reviewed</span><span>{project?.cursor || 0}/{workspace.totalParts} sections saved</span></div>
        <p className="translation-small">Keep this tab open while Gemini works. Closing it pauses after the current section; reopen the book and resume later. Completed text and your edits are kept.</p>
        <div className="translation-budget"><span>AI budget available today <strong>{money(workspace.budget.dailyRemaining)}</strong></span><span>Monthly remaining <strong>{money(workspace.budget.monthlyRemaining)}</strong></span><span>Draft AI usage/reservations <strong>{money(project?.budgetUsedUsd || 0)}</strong></span></div>
        <p className="translation-small">Limits: {money(workspace.budget.dailyLimit)}/UTC day and {money(workspace.budget.monthlyLimit)}/UTC month. Cover artwork is about $0.034, with a conservative $0.10 reservation. Generation pauses at the limit; failed requests may still use budget. Source text is sent to Google only after you start.</p>
        {!workspace.generationAvailable && <p className="translation-notice">{workspace.reason}</p>}
      </section>
      <section className="translation-panel" aria-labelledby="edit-book-title">
        <div className="translation-panel-heading"><div><p className="translation-kicker">Your editorial workspace</p><h2 id="edit-book-title">Edit and review Gemini’s translation</h2></div><label>Chapter<select aria-label="Translation chapter" value={chapter} onChange={event => { if (!chapterDirty || window.confirm('Discard unsaved chapter edits? Save first to keep them.')) { setChapterDirty(false); setChapter(Number(event.target.value)); } }}>{workspace.chapters.map(item => <option key={item.index} value={item.index}>{item.index + 1}. {item.title}{project?.reviewedChapters.includes(item.index) ? ' · Reviewed' : (project?.cursor || 0) > item.lastPart ? ' · Ready to edit' : ' · Waiting'}</option>)}</select></label></div>
        <ChapterEditor key={chapter} uid={uid} query={query} sourceId={source.id} modelId={modelId} sourceLanguage={source.language === 'Tigrinya' ? 'ti' : 'en'} language={language} index={chapter} ready={(project?.cursor || 0) > workspace.chapters[chapter].lastPart} locked={busy === 'publish'} onDirty={setChapterDirty} onSaved={refresh} onNext={() => { if (chapter + 1 < workspace.chapters.length) setChapter(value => value + 1); }} />
      </section>
      {project && <section className="translation-panel" aria-labelledby="sell-edition-title">
        <p className="translation-kicker">Affordable reading · Platform revenue</p><h2 id="sell-edition-title">Prepare the edition for readers</h2>
        <div className="translation-publication-grid"><div className="translation-cover-panel">
          {coverUrl ? <Image src={coverUrl} unoptimized alt={`${project.title} cover preview`} width={240} height={360} /> : <div className="translation-cover-empty"><ImagePlus size={32} /><p>{complete ? 'Generate the new cover artwork' : 'Your cover follows the completed text'}</p></div>}
          <button type="button" className="translation-button" disabled={!!busy || !complete || !workspace.generationAvailable} onClick={() => { if (!project.coverPath || window.confirm('Generate new artwork? This uses Gemini image-generation budget. Your current cover stays until the new one succeeds.')) void operation('cover', () => post('cover', { consent: true, regenerate: !!project.coverPath }), 'Cover artwork is ready for review.'); }}><ImagePlus size={16} />{project.coverPath ? 'Regenerate artwork' : 'Generate cover'}</button>
          <p className="translation-small">Title and author are typeset separately for clear Tigrinya and other supported text. Saving edition details updates the cover preview.</p>
        </div><div className="translation-details">
          <label>Translated book title<input lang={language} value={title} maxLength={200} onChange={event => { setTitle(event.target.value); metadataChanged(); }} /></label>
          {titleProblem && <p role="alert" className="translation-error">{titleProblem}</p>}<label>Editorial credit<input value={credit} maxLength={120} onChange={event => { setCredit(event.target.value); metadataChanged(); }} /></label>
          <label>Reader price (USD)<input inputMode="decimal" value={price} maxLength={5} onChange={event => { setPrice(event.target.value); metadataChanged(); }} /></label>
          <p className="translation-small">{source.category === 'African stories' ? 'Small-price stories share a cart payment. Existing cart minimums apply after discounts.' : 'Low-cost launch suggestions start at $0.99–$1.99, depending on length. You choose the final price.'}</p>
          <button type="button" className="translation-button" disabled={!!busy || !validPrice || !title.trim() || !credit.trim()} onClick={() => void operation('details', async () => { await post('details', { expectedVersion: project.version, title: title.trim(), editorCredit: credit.trim(), price: cents }); metadataEdited.current = false; setDetailsDirty(false); }, 'Edition details saved.')}>Save edition details</button>
          <div className="translation-research"><div className="translation-panel-heading"><h3>Price research</h3><button type="button" className="translation-button" disabled={!!busy} onClick={() => void operation('price', () => post('price'), 'Pricing research is saved. Review the suggestion before publishing.')}><Search size={15} />Check ebook prices</button></div>
            {project.priceResearch ? <><p><strong>Suggested launch price: {money(project.priceResearch.suggestedPrice / 100)}</strong></p><p className="translation-small">{project.priceResearch.explanation}</p>{project.priceResearch.comparables.length > 0 && <ul>{project.priceResearch.comparables.map((item, i) => <li key={i}><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a><span>{money(item.price / 100)} USD</span></li>)}</ul>}<p className="translation-small">Checked {new Date(project.priceResearch.checkedAt).toLocaleDateString()} · {project.priceResearch.method === 'market_comparison' ? 'Current published ebook prices' : 'Pricing guide; no current matching retail prices found'}</p></> : <p className="translation-small">Current ebook listings will be checked. If no comparable prices are available, the tool labels its suggestion as a pricing guide.</p>}
          </div>
        </div></div>
        <div className="translation-credits"><p>{source.attribution}</p><a href={source.licenseUrl} target="_blank" rel="noopener noreferrer">{source.license}</a><p>The free original stays available. This separate edition credits the original creators, AI assistance and your editorial work.</p></div>
        {workspace.restrictedSource && <label className="translation-rights">Publishing-rights evidence<p>This original is cleared only for {source.regions.join(', ')}. Before selling the translation in all AfroNarra territories, record evidence for the exact edition and territories. Translation does not remove the original copyright restrictions.</p><textarea rows={4} maxLength={2000} value={rightsEvidence} onChange={event => setRightsEvidence(event.target.value)} placeholder="Rights sources, dates, permission or public-domain assessment covering the sale territories…" /></label>}
        <label className="translation-confirm"><input type="checkbox" checked={rights} onChange={event => setRights(event.target.checked)} /><span>I have reviewed every chapter, approved the cover and reader price, and confirmed the publishing rights and credits.</span></label>
        <p className="translation-revenue">Revenue recipient: <strong>AfroNarra’s existing Stripe account</strong>. The platform keeps proceeds after payment processing. Readers buy once and retain the edition in their library.</p>
        <div className="translation-actions"><button type="button" className="translation-button translation-primary" disabled={!!busy || !!titleProblem || chapterDirty || detailsDirty || !allGenerated || reviewed !== workspace.chapters.length || !rights || !validPrice || !title.trim() || !credit.trim() || (workspace.restrictedSource && rightsEvidence.trim().length < 80)} onClick={() => void operation('publish', async () => { await post('publish', { expectedVersion: project.version, title: title.trim(), editorCredit: credit.trim(), price: cents, rightsConfirmed: true, rightsEvidence }); }, 'The translated edition is published for readers.')}><Check size={17} />{busy === 'publish' ? 'Publishing…' : project.bookId ? 'Publish reviewed updates' : 'Publish translated edition'}</button>{project.bookId && <Link href={`/book/${project.bookId}`} className="translation-button">View published edition</Link>}</div>
        {!allGenerated || reviewed !== workspace.chapters.length ? <p className="translation-small">Complete generation, cover and pricing, then mark every chapter reviewed to enable publication.</p> : (chapterDirty || detailsDirty) && <p className="translation-small">Save your latest edits before publishing.</p>}
      </section>}
    </>}
  </>;
}

function ChapterEditor({ uid, query, sourceId, sourceLanguage, language, modelId, index, ready, locked, onDirty, onSaved, onNext }: { uid: string; query: string; sourceId: string; sourceLanguage: string; language: string; modelId: TranslationModelId; index: number; ready: boolean; locked: boolean; onDirty: (dirty: boolean) => void; onSaved: () => Promise<AdminTranslationWorkspace>; onNext: () => void }) {
  const [data, setData] = useState<AdminTranslationChapter | null>(null), [text, setText] = useState(''), [title, setTitle] = useState('');
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  async function reload() {
    const chapter = await authenticatedGet<AdminTranslationChapter>(`${endpoint}?${query}&chapter=${index}`);
    if (alive.current && useAuthStore.getState().firebaseUser?.uid === uid) { setData(chapter); setText(chapter.text); setTitle(chapter.title); setDirty(false); }
  }
  useEffect(() => { let active = true; authenticatedGet<AdminTranslationChapter>(`${endpoint}?${query}&chapter=${index}`).then(chapter => { if (active && useAuthStore.getState().firebaseUser?.uid === uid) { setData(chapter); setText(chapter.text); setTitle(chapter.title); } }).catch(reason => { if (active) setError(problem(reason)); }); return () => { active = false; }; }, [query, index, ready, uid]);
  async function action(kind: 'save' | 'review') {
    if (!data || busy || locked) return; setBusy(true); setError(''); setNotice('');
    try {
      await authenticatedPost(endpoint, { action: kind, sourceId, language, modelId, expectedUid: uid, chapter: index, expectedVersion: data.version, ...(kind === 'save' ? { title: title.trim(), text } : { confirmed: true }) });
      if (!alive.current || useAuthStore.getState().firebaseUser?.uid !== uid) return;
      await reload(); await onSaved(); setNotice(kind === 'save' ? 'Chapter edits saved.' : 'Chapter marked reviewed.'); if (kind === 'review') onNext();
    } catch (reason) { if (alive.current) setError(problem(reason)); }
    finally { if (alive.current) setBusy(false); }
  }
  return <div className="translation-chapter">
    {error && <div role="alert" className="translation-error">{error}<button type="button" disabled={busy} onClick={() => { if (!dirty || window.confirm('Discard unsaved changes and reload the chapter?')) void reload().catch(reason => setError(problem(reason))); }}>Reload chapter</button></div>}
    {notice && <p role="status">{notice}</p>}
    {!data ? <p role="status">Loading chapter…</p> : <>
      <div className="translation-compare"><section><h3>Original · {data.sourceTitle}</h3><div className="translation-source-text" lang={sourceLanguage}>{data.sourceText}</div></section><section><label>Translated chapter heading<input lang={language} value={title} maxLength={300} disabled={!ready || busy || locked} onChange={event => { setTitle(event.target.value); setDirty(true); }} /></label><label>Gemini translation · edit here<textarea lang={language} rows={16} maxLength={200000} disabled={!ready || busy || locked} value={text} placeholder="Gemini’s completed translation will appear here." onChange={event => { setText(event.target.value); setDirty(true); }} /></label></section></div>
      {!ready && <p className="translation-small">Gemini has not finished this chapter yet. Start or resume generation above; you do not need to translate it yourself.</p>}
      {data.report.issues.length > 0 && ready && <details className="translation-checks"><summary>{data.report.blockers} text problems · {data.report.warnings} things to check</summary><ul>{data.report.issues.map((issue, i) => <li key={i}>{issue.message}</li>)}</ul><p>These are automated text checks. Review the actual meaning and language before marking the chapter reviewed.</p></details>}
      <div className="translation-actions"><button type="button" className="translation-button" disabled={!ready || busy || locked || !dirty || !title.trim()} onClick={() => void action('save')}>{busy ? 'Working…' : 'Save chapter edits'}</button><button type="button" className="translation-button" disabled={!ready || busy || locked || dirty || data.report.blockers > 0} onClick={() => void action('review')}><Check size={16} />{data.reviewed ? 'Reviewed · next chapter' : 'Mark reviewed & next'}</button>{dirty && <span className="translation-small">Unsaved chapter changes</span>}</div>
    </>}
  </div>;
}
