import 'server-only';
import { randomUUID } from 'node:crypto';
import type { Firestore, DocumentSnapshot } from 'firebase-admin/firestore';
import { z } from 'zod';
import { getAdminDb } from '@/lib/firebase/admin';
import { DEFAULT_TRANSLATION_BUDGET, MAX_TRANSLATION_DAILY_CENTS, MAX_TRANSLATION_MONTHLY_CENTS, type TranslationBudgetStatus } from '@/lib/translations/budget';
import type { AuthenticatedRequestUser } from './auth';
import { WatchError } from './watchErrors';

export const TRANSLATION_BUDGET_SETTINGS_PATH = 'translationSettings/budget';
type Snapshot = Pick<DocumentSnapshot, 'exists' | 'data'>;
const storedBudget = z.object({ daily: z.number().int().min(0).multipleOf(10000).max(MAX_TRANSLATION_DAILY_CENTS * 10000), monthly: z.number().int().min(0).multipleOf(10000).max(MAX_TRANSLATION_MONTHLY_CENTS * 10000), version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), updatedAt: z.number().int().nonnegative() });
export function translationLimits(snapshot: Snapshot) {
  if (!snapshot.exists) return { ...DEFAULT_TRANSLATION_BUDGET, version: 0, updatedAt: null };
  const parsed = storedBudget.safeParse(snapshot.data());
  if (!parsed.success) throw new WatchError(503, 'Translation budget settings need attention before new AI requests can run.');
  return { ...parsed.data, request: DEFAULT_TRANSLATION_BUDGET.request };
}
export function translationUsage(snapshot: Snapshot) {
  const value = snapshot.data()?.reserved ?? 0;
  if (!Number.isSafeInteger(value) || value < 0) throw new WatchError(503, 'Translation usage needs attention before new AI requests can run.');
  return value as number;
}
export function translationBudgetRefs(db: Firestore) {
  const date = new Date().toISOString();
  return { settings: db.doc(TRANSLATION_BUDGET_SETTINGS_PATH), day: db.doc(`translationUsage/day-${date.slice(0, 10)}`), month: db.doc(`translationUsage/month-${date.slice(0, 7)}`), utcDay: date.slice(0, 10), utcMonth: date.slice(0, 7) };
}
// Read the settings inside the same transaction as each reservation. An Admin
// save conflicts with a stale reservation, so the transaction retries with the
// new limits. Existing usage is never reset by changing a limit.
export function checkTranslationReservation(amount: number, settings: Snapshot, daily: Snapshot, monthly: Snapshot) {
  const limits = translationLimits(settings);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > limits.request) throw new WatchError(422, 'This AI request exceeds the $0.10 per-request limit.');
  const dailyUsed = translationUsage(daily), monthlyUsed = translationUsage(monthly);
  if (dailyUsed + amount > limits.daily || monthlyUsed + amount > limits.monthly) throw new WatchError(429, 'Translation spending limit reached. Adjust the budget in Admin → Translations or wait for the next UTC reset. Saved work is kept.');
  return { dailyUsed, monthlyUsed, limits };
}
export async function translationBudgetStatus(db: Firestore): Promise<TranslationBudgetStatus> {
  const refs = translationBudgetRefs(db);
  const [settings, day, month] = await Promise.all([refs.settings.get(), refs.day.get(), refs.month.get()]);
  const limits = translationLimits(settings), d = translationUsage(day), m = translationUsage(month);
  return { version: limits.version, updatedAt: limits.updatedAt, dailyLimit: limits.daily / 1e6, monthlyLimit: limits.monthly / 1e6, requestLimit: limits.request / 1e6,
    dailyUsed: d / 1e6, monthlyUsed: m / 1e6, dailyRemaining: Math.max(0, limits.daily - d) / 1e6, monthlyRemaining: Math.max(0, limits.monthly - m) / 1e6, utcDay: refs.utcDay, utcMonth: refs.utcMonth };
}
function administrator(actor: AuthenticatedRequestUser) {
  if (actor.role !== 'admin' || !['active', 'warned'].includes(actor.status)) throw new WatchError(403, 'Administrator access is required to manage translation spending.');
}
export const translationBudgetUpdate = z.object({ action: z.literal('budget'), expectedUid: z.string().min(1).max(128), expectedVersion: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
  dailyCents: z.number().int().min(0).max(MAX_TRANSLATION_DAILY_CENTS), monthlyCents: z.number().int().min(0).max(MAX_TRANSLATION_MONTHLY_CENTS) }).strict();
export async function readAdminTranslationBudget(actor: AuthenticatedRequestUser) {
  administrator(actor); return translationBudgetStatus(await getAdminDb());
}
export async function saveAdminTranslationBudget(actor: AuthenticatedRequestUser, input: z.infer<typeof translationBudgetUpdate>) {
  administrator(actor); translationBudgetUpdate.parse(input);
  if (input.expectedUid !== actor.uid) throw new WatchError(409, 'Your account changed. Reload the budget settings.');
  const db = await getAdminDb(), ref = db.doc(TRANSLATION_BUDGET_SETTINGS_PATH), audit = db.doc(`translationBudgetChanges/${randomUUID()}`);
  await db.runTransaction(async tx => {
    const current = translationLimits(await tx.get(ref));
    if (current.version !== input.expectedVersion) throw new WatchError(409, 'Another administrator changed the budget. Reload the latest limits before saving.');
    const next = { daily: input.dailyCents * 10000, monthly: input.monthlyCents * 10000 };
    const now = Date.now();
    tx.set(ref, { ...next, version: current.version + 1, updatedAt: now, updatedBy: actor.uid });
    tx.create(audit, { before: { daily: current.daily, monthly: current.monthly }, after: next, version: current.version + 1, changedAt: now, changedBy: actor.uid });
  });
  return translationBudgetStatus(db);
}
