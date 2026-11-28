import 'server-only';
import { randomUUID } from 'node:crypto';
import type { AuthenticatedRequestUser } from './auth';
import { WatchError } from './watchErrors';
import { budgetRefs, initialTranslationProject, translationProjectId, type TranslationContext } from './adminTranslations';
import { generationRequest, generationReservation, generateTranslationPart, TRANSLATION_BUDGET, TRANSLATION_PROMPT_VERSION, type GeneratedTranslation } from './adminTranslationGemini';
import { geminiAvailability } from './translationGemini';
import { TRANSLATION_MODELS, type TranslationModelId } from '@/lib/translations/models';
import { translationTitleProblem } from '@/lib/translations/languages';
import type { TranslationSample } from '@/lib/translations/adminTypes';
import { reviewTranslation } from '@/lib/translations/review';
import { checkTranslationReservation } from './translationBudget';
import { checkTranslationDraftState } from './translationDraftState';

function sampleRequest(context: TranslationContext, part: number, model: TranslationModelId) {
  const section = context.source.parts[part];
  if (!section) throw new WatchError(400, 'Choose an available source section.');
  const chapters = context.source.chapters.filter(chapter => section.blocks.some(block => block.chapter === chapter.index));
  const continuity = part > 0 ? { source: context.source.parts[part - 1].blocks.map(block => block.text).join('\n').slice(-400), translation: '' } : null;
  return generationRequest(context.source.title, section, chapters, context.language.code, model, continuity);
}
const sampleId = (part: number) => `v${TRANSLATION_PROMPT_VERSION}-part-${part}`;
type SavedSample = { translation: GeneratedTranslation; modelId: TranslationModelId; part: number; createdAt: number; used: number };
function preview(context: TranslationContext, saved: SavedSample): TranslationSample {
  const section = context.source.parts[saved.part];
  const sourceText = section.blocks.map(block => block.text).join('\n\n');
  const translatedText = section.blocks.map(block => saved.translation.blocks.find(value => value.id === block.id)!.text).join('\n\n');
  const checks = reviewTranslation([{ id: 'sample', title: 'Sample', text: sourceText }], [{ id: 'sample', text: translatedText }], [], context.language.name);
  const titleProblem = translationTitleProblem(saved.translation.title, context.language.code);
  return { modelId: saved.modelId, part: saved.part, title: saved.translation.title, sourceText, translatedText, createdAt: saved.createdAt, costUsd: saved.used / 1e6,
    warnings: [...(titleProblem ? [titleProblem] : []), ...checks.issues.map(issue => issue.message)] };
}
export async function adminTranslationSamples(context: TranslationContext, actor: AuthenticatedRequestUser, part: number) {
  const quotes = TRANSLATION_MODELS.map(model => ({ modelId: model.id, reservationUsd: generationReservation(sampleRequest(context, part, model.id), model.id) / 1e6 }));
  const records = await Promise.all(TRANSLATION_MODELS.map(async model => {
    const id = translationProjectId(actor.uid, context.source.title.id, context.language.code, context.source.sourceHash, model.id);
    const ref = context.db.doc(`adminTranslationProjects/${id}`);
    const [project, sample] = await Promise.all([ref.get(), ref.collection('samples').doc(sampleId(part)).get()]);
    return project.exists && !project.data()?.deletedAt && sample.exists ? sample : null;
  }));
  return { part, sourceText: context.source.parts[part].blocks.map(block => block.text).join('\n\n'), quotes,
    samples: records.flatMap(record => record ? [preview(context, record.data() as SavedSample)] : []) };
}
export async function generateAdminTranslationSample(context: TranslationContext, actor: AuthenticatedRequestUser, part: number) {
  if (!geminiAvailability(actor).aiAvailable) throw new WatchError(503, 'Gemini generation is not configured.');
  const { db, ref, model, source } = context, body = sampleRequest(context, part, model.id), sample = ref.collection('samples').doc(sampleId(part));
  const cached = context.project ? await sample.get() : null;
  if (cached?.exists) return { sample: preview(context, cached.data() as SavedSample), cached: true };
  const reservation = generationReservation(body, model.id);
  if (reservation > TRANSLATION_BUDGET.request) throw new WatchError(422, 'This sample exceeds the per-request budget.');
  const { day, month, settings } = budgetRefs(db), lease = randomUUID(), request = ref.collection('requests').doc(lease);
  const reserved = await db.runTransaction(async tx => {
    const [current, daily, monthly, existing, limits] = await tx.getAll(ref, day, month, sample, settings);
    const old = current.data();
    checkTranslationDraftState(old, context, true);
    if (existing.exists) return false;
    if (old?.leaseUntil > Date.now()) throw new WatchError(409, 'A translation operation is running. Wait for it to finish.');
    const { dailyUsed: d, monthlyUsed: m } = checkTranslationReservation(reservation, limits, daily, monthly);
    tx.set(ref, { ...(!old?.deletedAt && old || initialTranslationProject(context, actor)), lease, leaseUntil: Date.now() + 120000, budgetUsedUsd: Number(old?.budgetUsedUsd || 0) + reservation / 1e6 });
    tx.set(day, { reserved: d + reservation }); tx.set(month, { reserved: m + reservation });
    tx.create(request, { kind: 'sample', modelId: model.id, part, status: 'running', reserved: reservation, createdAt: Date.now() });
    return true;
  });
  if (!reserved) return { sample: preview(context, (await sample.get()).data() as SavedSample), cached: true };
  try {
    const generated = await generateTranslationPart(body, source.parts[part], model.id);
    await db.runTransaction(async tx => {
      const [current, hold, daily, monthly] = await tx.getAll(ref, request, day, month);
      const value = current.data();
      if (!value || value.lease !== lease || hold.data()?.status !== 'running') throw Error('Sample reservation changed');
      const used = generated.measuredCost !== null && generated.measuredCost <= reservation ? generated.measuredCost : reservation;
      tx.set(sample, { modelId: model.id, part, translation: generated.translation, used, createdAt: Date.now() });
      tx.update(ref, { lease: null, leaseUntil: 0, budgetUsedUsd: Math.max(0, Number(value.budgetUsedUsd || 0) - (reservation - used) / 1e6), updatedAt: Date.now() });
      tx.update(request, { status: 'complete', used, finishedAt: Date.now() });
      tx.set(day, { reserved: Math.max(0, Number(daily.data()?.reserved || 0) - (reservation - used)) });
      tx.set(month, { reserved: Math.max(0, Number(monthly.data()?.reserved || 0) - (reservation - used)) });
    });
  } catch (error) {
    await db.runTransaction(async tx => { const current = await tx.get(ref); if (current.data()?.lease === lease) { tx.update(ref, { lease: null, leaseUntil: 0 }); tx.update(request, { status: 'failed', finishedAt: Date.now() }); } }).catch(() => undefined);
    if (error instanceof WatchError) throw error;
    throw new WatchError(502, 'The selected model could not finish the sample. Your book draft has not been replaced.');
  }
  return { sample: preview(context, (await sample.get()).data() as SavedSample), cached: false };
}
