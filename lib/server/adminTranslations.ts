import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { getAdminDb, getAdminBucket } from '@/lib/firebase/admin';
import { translationLanguage, translationTitleProblem } from '@/lib/translations/languages';
import type { AdminTranslationChapter, AdminTranslationWorkspace, TranslationProject, SavedTranslationProject } from '@/lib/translations/adminTypes';
import { freeTitle } from '@/lib/free/catalog';
import { reviewTranslation } from '@/lib/translations/review';
import { adminTranslationSource, joinTranslationBlocks } from './adminTranslationSource';
import { generationRequest, generationReservation, generateTranslationPart, TRANSLATION_BUDGET, type GeneratedTranslation } from './adminTranslationGemini';
import { geminiAvailability } from './translationGemini';
import { WatchError } from './watchErrors';
import type { AuthenticatedRequestUser } from './auth';
import { LEGACY_TRANSLATION_MODEL, translationModel, translationModelRates, type TranslationModelId } from '@/lib/translations/models';
import { checkTranslationReservation, translationBudgetRefs, translationBudgetStatus } from './translationBudget';
import { checkTranslationDraftState } from './translationDraftState';

export function translationAdministrator(actor: AuthenticatedRequestUser) {
  if (actor.role !== 'admin') throw new WatchError(403, 'Administrator access is required for translations.');
}
export async function savedAdminTranslations(actor: AuthenticatedRequestUser) {
  translationAdministrator(actor);
  const docs = await (await getAdminDb()).collection('adminTranslationProjects').where('ownerUid', '==', actor.uid).limit(500).get();
  const projects: SavedTranslationProject[] = docs.docs.filter(doc => !doc.data().deletedAt).map(doc => {
    const value = doc.data() as TranslationProject;
    return { projectId: doc.id, sourceId: value.sourceId, language: value.language, modelId: value.modelId || LEGACY_TRANSLATION_MODEL, title: value.title, cursor: value.cursor, totalParts: value.totalParts,
      version: value.version, draftEpoch: value.draftEpoch || 0, bookId: value.bookId, updatedAt: value.updatedAt,
      isRunning: Math.max(value.leaseUntil || 0, value.assetLeaseUntil || 0) > Date.now() };
  }).sort((a, b) => b.updatedAt - a.updatedAt);
  const pendingDeletions: SavedTranslationProject[] = docs.docs.filter(doc => doc.data().deletedAt && !doc.data().cleanupComplete).map(doc => {
    const value = doc.data();
    return { projectId: doc.id, sourceId: value.sourceId, language: value.language, modelId: value.modelId || LEGACY_TRANSLATION_MODEL, title: freeTitle(value.sourceId)?.title || 'Translation draft',
      cursor: 0, totalParts: 0, version: value.deletedVersion, draftEpoch: value.deletedDraftEpoch, bookId: null, updatedAt: value.deletedAt, isRunning: value.cleanupLeaseUntil > Date.now() };
  });
  return { projects, pendingDeletions };
}
const selectedModel = z.enum(['gemini-3.8-flash', 'gemini-3.1-pro-preview', 'gemini-3.5-flash-lite']).default(LEGACY_TRANSLATION_MODEL);
export const adminTranslationSelection = z.object({ sourceId: z.string().regex(/^[a-z0-9-]{1,100}$/), language: z.string().max(10), modelId: selectedModel }).strict();
const expectedAccount = z.string().min(1).max(128);
const expectedDraftEpoch = z.number().int().nonnegative().default(0);
export const adminTranslationAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('sample'), sourceId: z.string(), language: z.string(), modelId: selectedModel, expectedDraftEpoch, expectedUid: expectedAccount, part: z.number().int().nonnegative(), consent: z.literal(true) }).strict(),
  z.object({ action: z.literal('generate'), sourceId: z.string(), language: z.string(), modelId: selectedModel, expectedDraftEpoch, expectedUid: expectedAccount, expectedCursor: z.number().int().nonnegative(), consent: z.literal(true) }).strict(),
  z.object({ action: z.literal('save'), sourceId: z.string(), language: z.string(), modelId: selectedModel, expectedDraftEpoch, expectedUid: expectedAccount, chapter: z.number().int().nonnegative(), expectedVersion: z.number().int().nonnegative(), title: z.string().trim().min(1).max(300), text: z.string().max(200000) }).strict(),
  z.object({ action: z.literal('review'), sourceId: z.string(), language: z.string(), modelId: selectedModel, expectedDraftEpoch, expectedUid: expectedAccount, chapter: z.number().int().nonnegative(), expectedVersion: z.number().int().nonnegative(), confirmed: z.literal(true) }).strict(),
  z.object({ action: z.literal('cover'), sourceId: z.string(), language: z.string(), modelId: selectedModel, expectedDraftEpoch, expectedUid: expectedAccount, consent: z.literal(true), regenerate: z.boolean().default(false) }).strict(),
  z.object({ action: z.literal('price'), sourceId: z.string(), language: z.string(), modelId: selectedModel, expectedDraftEpoch, expectedUid: expectedAccount }).strict(),
  z.object({ action: z.literal('details'), sourceId: z.string(), language: z.string(), modelId: selectedModel, expectedDraftEpoch, expectedUid: expectedAccount, expectedVersion: z.number().int().nonnegative(), title: z.string().trim().min(1).max(200), editorCredit: z.string().trim().min(1).max(120), price: z.number().int().min(10).max(999) }).strict(),
  z.object({ action: z.literal('publish'), sourceId: z.string(), language: z.string(), modelId: selectedModel, expectedDraftEpoch, expectedUid: expectedAccount, expectedVersion: z.number().int().nonnegative(), title: z.string().trim().min(1).max(200), editorCredit: z.string().trim().min(1).max(120), price: z.number().int().min(10).max(999), rightsConfirmed: z.literal(true), rightsEvidence: z.string().trim().max(2000).default('') }).strict(),
]);
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const partId = (index: number) => `part-${String(index).padStart(5, '0')}`;
export async function translationContext(actor: AuthenticatedRequestUser, selection: { sourceId: string; language: string; modelId?: string }, country: string | null) {
  translationAdministrator(actor); const parsed = adminTranslationSelection.parse({ sourceId: selection.sourceId, language: selection.language, modelId: selection.modelId });
  const model = translationModel(parsed.modelId)!;
  const language = translationLanguage(selection.language);
  if (!language) throw new WatchError(400, 'Choose a supported translation language.');
  const source = await adminTranslationSource(selection.sourceId, country);
  if (source.title.language === language.name) throw new WatchError(400, 'Choose a language different from the original book.');
  const id = translationProjectId(actor.uid, selection.sourceId, language.code, source.sourceHash, model.id);
  const db = await getAdminDb(), ref = db.doc(`adminTranslationProjects/${id}`);
  const record = (await ref.get()).data();
  const project = record?.deletedAt ? undefined : record as TranslationProject | undefined;
  return { db, ref, project, id, source, language, model, draftEpoch: Number(record?.draftEpoch || 0) };
}
export const translationProjectId = (uid: string, sourceId: string, language: string, sourceHash: string, model: TranslationModelId) => digest(`${uid}:${sourceId}:${language}:${sourceHash}${model === LEGACY_TRANSLATION_MODEL ? '' : ':' + model}`).slice(0, 40);
export type TranslationContext = Awaited<ReturnType<typeof translationContext>>;
type Context = TranslationContext;
export function budgetRefs(db: Firestore) {
  return translationBudgetRefs(db);
}
export async function adminTranslationWorkspace(context: Context, actor: AuthenticatedRequestUser): Promise<AdminTranslationWorkspace> {
  const { source, project, db } = context, budget = await translationBudgetStatus(db);
  const availability = geminiAvailability(actor);
  const quotes = source.parts.map(part => generationReservation(generationRequest(source.title, part, source.chapters.filter(chapter => part.blocks.some(block => block.chapter === chapter.index)), context.language.code, context.model.id), context.model.id) + Math.ceil(4096 * translationModelRates(context.model.id).input));
  return { project: project || null, modelId: context.model.id, draftEpoch: context.draftEpoch, estimate: { textUpperUsd: quotes.reduce((sum, value) => sum + value, 0) / 1e6, sectionUpperUsd: Math.max(...quotes) / 1e6, coverReservationUsd: .1 }, sourceHash: source.sourceHash, sourceWords: source.words, chapters: source.chapters, totalParts: source.parts.length, suggestedPrice: source.suggestedPrice,
    generationAvailable: availability.aiAvailable, reason: availability.aiAvailable ? 'Gemini can draft the book and cover when you start generation.' : availability.aiReason, restrictedSource: source.title.regions.length > 0,
    budget: { dailyRemaining: budget.dailyRemaining, monthlyRemaining: budget.monthlyRemaining, dailyLimit: budget.dailyLimit, monthlyLimit: budget.monthlyLimit } };
}
export function initialTranslationProject(context: Context, actor: AuthenticatedRequestUser): TranslationProject {
  return { id: context.id, ownerUid: actor.uid, sourceId: context.source.title.id, sourceHash: context.source.sourceHash, language: context.language.code, modelId: context.model.id, draftEpoch: context.draftEpoch,
    cursor: 0, totalParts: context.source.parts.length, chapterCount: context.source.chapters.length, version: 0, title: context.source.title.title,
    editorCredit: 'AfroNarra editorial team', price: context.source.suggestedPrice, reviewedChapters: [], bookId: null, publishedVersion: null, updatedAt: Date.now() };
}
export async function translationPartRequest(context: Context, index: number) {
  const part = context.source.parts[index];
  if (!part) throw new WatchError(400, 'Choose an available source section.');
  let continuity = null;
  if (index > 0) {
    const previous = (await context.ref.collection('parts').doc(partId(index - 1)).get()).data()?.translation as GeneratedTranslation | undefined;
    continuity = { source: context.source.parts[index - 1].blocks.map(block => block.text).join('\n').slice(-400), translation: previous?.blocks.map(block => block.text).join('\n').slice(-400) || '' };
  }
  return generationRequest(context.source.title, part, context.source.chapters.filter(chapter => part.blocks.some(block => block.chapter === chapter.index)), context.language.code, context.model.id, continuity);
}
export async function adminTranslationChapter(context: Context, index: number): Promise<AdminTranslationChapter> {
  const { project, ref, source } = context, chapter = source.chapters[index];
  if (!chapter) throw new WatchError(404, 'This chapter is unavailable.');
  const ids = Array.from({ length: chapter.lastPart - chapter.firstPart + 1 }, (_, i) => chapter.firstPart + i);
  const [saved, ...parts] = await Promise.all([ref.collection('chapters').doc(String(index)), ...ids.map(i => ref.collection('parts').doc(partId(i)))].map(doc => project ? doc.get() : Promise.resolve({ data: () => undefined })));
  const blocks = ids.flatMap(i => source.parts[i].blocks.filter(block => block.chapter === index));
  const sourceText = joinTranslationBlocks(blocks, block => block.text);
  const translations = new Map(parts.flatMap((part, i) => {
    const result = part.data()?.translation as GeneratedTranslation | undefined;
    return source.parts[ids[i]].blocks.filter(block => block.chapter === index).map(block => [block.id, result?.blocks.find(item => item.id === block.id)?.text || ''] as const);
  }));
  const generated = joinTranslationBlocks(blocks, block => translations.get(block.id) || '', true);
  const first = parts[0]?.data()?.translation as GeneratedTranslation | undefined;
  const text = saved.data()?.text ?? generated, title = saved.data()?.title ?? first?.chapters.find(item => item.index === index)?.title ?? chapter.title;
  const report = reviewTranslation([{ id: String(index), title: chapter.title, text: sourceText }], [{ id: String(index), text }], [], context.language.name);
  // Proper-name-only front matter can legitimately stay unchanged. Keep the
  // warning visible while allowing the administrator to review it explicitly.
  report.issues = report.issues.map(issue => issue.code === 'unchanged' ? { ...issue, severity: 'warning' as const } : issue);
  report.blockers = report.issues.filter(issue => issue.severity === 'blocker').length; report.warnings = report.issues.filter(issue => issue.severity === 'warning').length;
  return { index, title, sourceTitle: chapter.title, sourceText, text, ready: !!project && project.cursor > chapter.lastPart,
    version: saved.data()?.version || 0, reviewed: project?.reviewedChapters.includes(index) || false,
    report };
}
export async function generateAdminTranslation(context: Context, actor: AuthenticatedRequestUser, expectedCursor: number) {
  if (!geminiAvailability(actor).aiAvailable) throw new WatchError(503, 'Gemini generation is not configured.');
  const { db, ref, source, model } = context;
  const part = source.parts[expectedCursor];
  if (!part) throw new WatchError(409, 'This book draft is already complete. Reload to review it.');
  const body = await translationPartRequest(context, expectedCursor), reservation = generationReservation(body, model.id);
  if (reservation > TRANSLATION_BUDGET.request) throw new WatchError(422, 'This section exceeds the generation cost limit.');
  const { day, month, settings } = budgetRefs(db), lease = randomUUID(), call = ref.collection('requests').doc(lease);
  await db.runTransaction(async tx => {
    const [current, daily, monthly, limits] = await tx.getAll(ref, day, month, settings);
    const old = current.data();
    checkTranslationDraftState(old, context, true);
    if ((old?.cursor || 0) !== expectedCursor) throw new WatchError(409, 'Another tab has advanced this translation. Reload to continue.');
    if (old?.leaseUntil > Date.now()) throw new WatchError(409, 'Gemini is already translating this section. Wait for it to finish.');
    const { dailyUsed: d, monthlyUsed: m } = checkTranslationReservation(reservation, limits, daily, monthly);
    const initial = initialTranslationProject(context, actor);
    tx.set(ref, { ...(!old?.deletedAt && old || initial), lease, leaseUntil: Date.now() + 120000, budgetUsedUsd: Number(old?.budgetUsedUsd || 0) + reservation / 1e6 });
    tx.set(day, { reserved: d + reservation }); tx.set(month, { reserved: m + reservation });
    tx.create(call, { status: 'running', reserved: reservation, createdAt: Date.now() });
  });
  try {
    const result = await generateTranslationPart(body, part, model.id);
    await db.runTransaction(async tx => {
      const [current, request, daily, monthly] = await tx.getAll(ref, call, day, month);
      const old = current.data();
      if (!old || old.lease !== lease || old.cursor !== expectedCursor || request.data()?.status !== 'running') throw Error('Generation reservation changed');
      const used = result.measuredCost !== null && result.measuredCost <= reservation ? result.measuredCost : reservation;
      tx.set(ref.collection('parts').doc(partId(expectedCursor)), { index: expectedCursor, translation: result.translation, model: model.id, createdAt: Date.now() });
      tx.update(ref, { cursor: expectedCursor + 1, version: old.version + 1, title: expectedCursor === 0 ? result.translation.title : old.title, lease: null, leaseUntil: 0, budgetUsedUsd: Math.max(0, Number(old.budgetUsedUsd || 0) - (reservation - used) / 1e6), updatedAt: Date.now() });
      tx.update(call, { status: 'complete', used, finishedAt: Date.now() });
      // Validated provider usage settles a successful reservation once. Unknown
      // or failed calls keep their full reservation, including after timeouts.
      tx.set(day, { reserved: Math.max(0, Number(daily.data()?.reserved || 0) - (reservation - used)) });
      tx.set(month, { reserved: Math.max(0, Number(monthly.data()?.reserved || 0) - (reservation - used)) });
    });
  } catch (error) {
    await db.runTransaction(async tx => {
      const current = await tx.get(ref);
      if (current.data()?.lease === lease) { tx.update(ref, { lease: null, leaseUntil: 0 }); tx.update(call, { status: 'failed', finishedAt: Date.now() }); }
    }).catch(() => undefined);
    if (error instanceof WatchError) throw error;
    throw new WatchError(502, 'Gemini could not complete this section. Completed text is saved. Retry to continue.');
  }
  return { cursor: expectedCursor + 1, totalParts: source.parts.length };
}
export async function saveAdminChapter(context: Context, input: { chapter: number; expectedVersion: number; title: string; text: string }) {
  const current = await adminTranslationChapter(context, input.chapter);
  if (!current.ready) throw new WatchError(409, 'Wait for Gemini to finish this chapter before editing it.');
  if (Buffer.byteLength(input.text, 'utf8') > 600000) throw new WatchError(413, 'This chapter is too large.');
  const ref = context.ref.collection('chapters').doc(String(input.chapter));
  await context.db.runTransaction(async tx => {
    const [saved, project] = await tx.getAll(ref, context.ref);
    checkTranslationDraftState(project.data(), context);
    if (!project.exists || (saved.data()?.version || 0) !== input.expectedVersion) throw new WatchError(409, 'This chapter changed in another tab. Reload before saving.');
    tx.set(ref, { title: input.title, text: input.text, version: input.expectedVersion + 1, updatedAt: Date.now() });
    tx.update(context.ref, { reviewedChapters: project.data()!.reviewedChapters.filter((index: number) => index !== input.chapter), version: project.data()!.version + 1, updatedAt: Date.now() });
  });
}
export async function reviewAdminChapter(context: Context, input: { chapter: number; expectedVersion: number }) {
  const chapter = await adminTranslationChapter(context, input.chapter);
  if (!chapter.ready || chapter.report.blockers) throw new WatchError(422, 'Finish and check this chapter before marking it reviewed.');
  await context.db.runTransaction(async tx => {
    const [saved, project] = await tx.getAll(context.ref.collection('chapters').doc(String(input.chapter)), context.ref);
    checkTranslationDraftState(project.data(), context);
    if (!project.exists || (saved.data()?.version || 0) !== input.expectedVersion) throw new WatchError(409, 'The chapter changed. Reload it before reviewing.');
    tx.update(context.ref, { reviewedChapters: [...new Set([...project.data()!.reviewedChapters, input.chapter])], version: project.data()!.version + 1, updatedAt: Date.now() });
  });
}
export async function saveAdminTranslationDetails(context: Context, input: { expectedVersion: number; title: string; editorCredit: string; price: number }) {
  await context.db.runTransaction(async tx => {
    const current = await tx.get(context.ref);
    checkTranslationDraftState(current.data(), context);
    if (!current.exists || current.data()?.version !== input.expectedVersion) throw new WatchError(409, 'This draft changed. Reload its details before saving.');
    tx.update(context.ref, { title: input.title, editorCredit: input.editorCredit, price: input.price, version: input.expectedVersion + 1, updatedAt: Date.now() });
  });
}
export const escapeTranslationText = (text: string) => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
export function translatedChapterHtml(text: string) { return text.split(/\n\s*\n/u).filter(value => value.trim()).map(value => `<p>${escapeTranslationText(value).replace(/\n/g, '<br>')}</p>`).join(''); }

export async function publishAdminTranslation(context: Context, actor: AuthenticatedRequestUser, input: Extract<z.infer<typeof adminTranslationAction>, { action: 'publish' }>) {
  const { source, language, ref, db } = context;
  const titleProblem = translationTitleProblem(input.title, language.code);
  if (titleProblem) throw new WatchError(422, titleProblem);
  if (!context.project?.coverArtPath || !context.project.priceResearch) throw new WatchError(422, 'Generate a cover and check the suggested price before publishing.');
  if (source.title.regions.length && input.rightsEvidence.trim().length < 80) throw new WatchError(422, 'This original is cleared only for limited territories. Add evidence that permits publishing the translation in all territories where AfroNarra sells it.');
  const type = source.title.category === 'African stories' ? 'short_story' : 'book';
  if (type === 'book' && input.price < 50) throw new WatchError(400, 'Book editions start at $0.50.');
  // Reuse legacy Tigrinya edition IDs so existing purchases keep their access.
  const bookId = 'translation_' + digest(actor.uid + ':' + source.title.id + (language.code === 'ti' ? '' : ':' + language.code)).slice(0, 40);
  const bookRef = db.doc(`books/${bookId}`), policyRef = db.doc(`platformBookRevenue/${bookId}`);
  const chapters = await Promise.all(source.chapters.map(chapter => adminTranslationChapter(context, chapter.index)));
  if (chapters.some(chapter => !chapter.ready || chapter.report.blockers || !chapter.reviewed)) throw new WatchError(422, 'Review and save every translated chapter before publishing.');
  const artPath = context.project.coverArtPath;
  if (!artPath.startsWith(`admin-translations/${actor.uid}/${context.id}/`)) throw new WatchError(409, 'The cover needs review.');
  const bucket = await getAdminBucket(), [art] = await bucket.file(artPath).download();
  if (art.length > 3000000) throw new WatchError(422, 'This cover exceeds its size limit.');
  const { composeTranslationCover } = await import('./adminTranslationAssets');
  const cover = await composeTranslationCover(art, input.title, source.title.author), token = randomUUID();
  const coverPath = `covers/${actor.uid}/${bookId}/translation-${randomUUID()}.jpg`;
  await bucket.file(coverPath).save(cover, { resumable: false, contentType: 'image/jpeg', metadata: { cacheControl: 'public, max-age=31536000, immutable', metadata: { firebaseStorageDownloadTokens: token } } });
  const coverUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(coverPath)}?alt=media&token=${token}`;
  try { return await db.runTransaction(async tx => {
    const [project, existing, policy, deletion] = await tx.getAll(ref, bookRef, policyRef, db.doc(`bookDeletions/${bookId}`));
    checkTranslationDraftState(project.data(), context);
    const oldChapters = await tx.get(bookRef.collection('chapters'));
    const data = project.data();
    if (!data || data.version !== input.expectedVersion || data.cursor !== data.totalParts || data.sourceHash !== source.sourceHash || data.reviewedChapters.length !== source.chapters.length) throw new WatchError(409, 'The translation changed. Reload and review it before publishing.');
    if (deletion.exists) throw new WatchError(409, 'This edition was deleted. It cannot be silently recreated.');
    if (existing.exists && (existing.data()?.sellerId !== actor.uid || policy.data()?.sourceId !== source.title.id || policy.data()?.recipient !== 'platform')) throw new WatchError(409, 'The existing edition ownership needs review.');
    const now = new Date();
    const credit = `${source.title.attribution}\nSource: ${source.title.sourceUrl}\nLicense: ${source.title.license} (${source.title.licenseUrl}).\nGemini-assisted ${language.name} translation. Edited and reviewed by ${input.editorCredit}. Published by AfroNarra. This edition adapts the original text; original source-license permissions remain applicable.\n${input.rightsEvidence}`.trim();
    const count = chapters.reduce((sum, chapter) => sum + chapter.text.split(/[\s፡]+/u).length, 0);
    tx.set(bookRef, { sellerId: actor.uid, sellerName: 'AfroNarra', sellerHandle: 'afronarra', sellerVerified: true,
      title: input.title, authorName: source.title.author, publicationType: type, contentFormat: 'text',
      description: `${language.name} edition of “${source.title.title}”. AI-generated cover artwork.\n\n${credit}`, coverUrl, coverBgColor: '#211c12', coverAccentColor: '#c5a56a', genre: 'Fiction', language: language.name,
      targetAgeGroup: type === 'short_story' ? 'children' : 'all', isbn: null, price: input.price, status: 'live', isFeatured: existing.data()?.isFeatured || false,
      inSubscription: false, subscriptionTiers: [], subscriptionOptInType: 'sell_only', subscriptionEligibleFrom: null, previewPercentage: 10,
      totalSales: existing.data()?.totalSales || 0, totalBorrows: existing.data()?.totalBorrows || 0, averageRating: existing.data()?.averageRating || 0, reviewCount: existing.data()?.reviewCount || 0,
      publishedAt: existing.data()?.publishedAt || now, createdAt: existing.data()?.createdAt || now, updatedAt: now, flagReason: null, flagCount: 0,
      readTime: `${Math.max(1, Math.ceil(count / 200))} min`, wordCount: count, chapterCount: chapters.length, tags: [language.name.toLowerCase(), 'translation'],
      copyrightBasis: source.title.regions.length ? 'public_domain' : 'licensed', copyrightDetails: credit, copyrightAttestationAccepted: true, copyrightReviewStatus: 'approved',
    }, { merge: true });
    const currentChapterIds = new Set(chapters.map((_, index) => `section-${index + 1}`));
    const obsolete = oldChapters.docs.filter(chapter => !currentChapterIds.has(chapter.id));
    if (obsolete.length + chapters.length > 480) throw new WatchError(409, 'The older edition needs chapter cleanup before this update can be published.');
    obsolete.forEach(chapter => tx.delete(chapter.ref));
    chapters.forEach((chapter, index) => tx.set(bookRef.collection('chapters').doc(`section-${index + 1}`), {
      bookId, chapterNumber: index + 1, title: chapter.title, content: translatedChapterHtml(chapter.text) + (index === chapters.length - 1 ? `<p>${escapeTranslationText(credit).replace(/\n/g, '<br>')}</p>` : ''),
      wordCount: chapter.text.split(/[\s፡]+/u).length, isPreview: index === 0 && chapters.length > 1, isLocked: index > 0 || chapters.length === 1, createdAt: now, updatedAt: now,
    }));
    tx.set(policyRef, { version: 2, recipient: 'platform', kind: 'translation', ownerUid: actor.uid, sourceId: source.title.id, sourceHash: source.sourceHash, draftVersion: data.version,
      language: language.code, translationModel: context.model.id, translationProjectId: context.id, rightsScope: 'worldwide', rightsEvidence: input.rightsEvidence, rightsApprovedBy: actor.uid, editorCredit: input.editorCredit, humanReviewConfirmedBy: actor.uid, humanReviewConfirmedAt: now });
    tx.update(ref, { bookId, title: input.title, editorCredit: input.editorCredit, price: input.price, version: data.version + 1, publishedVersion: data.version + 1, updatedAt: Date.now() });
    return { bookId };
  }); } catch (error) { await bucket.file(coverPath).delete({ ignoreNotFound: true }).catch(() => undefined); throw error; }
}
