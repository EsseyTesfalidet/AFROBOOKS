'use client';

import { useEffect, useRef, useState } from 'react';
import { authenticatedGet, authenticatedPost } from '@/lib/firebase/request';
import { useAuthStore } from '@/store/authStore';
import { MAX_TRANSLATION_DAILY_CENTS, MAX_TRANSLATION_MONTHLY_CENTS, translationBudgetCents, type TranslationBudgetStatus } from '@/lib/translations/budget';

const endpoint = '/api/admin/translations';
const money = (amount: number) => `$${amount.toFixed(2)}`;
const problem = (error: unknown) => error instanceof Error ? error.message : 'The spending limits could not be updated.';

export default function TranslationBudgetControls({ uid, onSaved }: { uid: string; onSaved: () => void }) {
  const [budget, setBudget] = useState<TranslationBudgetStatus | null>(null);
  const [daily, setDaily] = useState(''), [monthly, setMonthly] = useState('');
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState('');
  const alive = useRef(true);
  const current = () => alive.current && useAuthStore.getState().firebaseUser?.uid === uid;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  function received(value: TranslationBudgetStatus) {
    setBudget(value); setDaily(value.dailyLimit.toFixed(2)); setMonthly(value.monthlyLimit.toFixed(2));
  }
  useEffect(() => {
    let active = true;
    authenticatedGet<TranslationBudgetStatus>(`${endpoint}?view=budget`).then(value => { if (active && useAuthStore.getState().firebaseUser?.uid === uid) received(value); })
      .catch(reason => { if (active) setError(problem(reason)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [uid]);
  const dailyCents = translationBudgetCents(daily, MAX_TRANSLATION_DAILY_CENTS), monthlyCents = translationBudgetCents(monthly, MAX_TRANSLATION_MONTHLY_CENTS);
  const changed = !!budget && (dailyCents !== Math.round(budget.dailyLimit * 100) || monthlyCents !== Math.round(budget.monthlyLimit * 100));
  async function reload() {
    setLoading(true); setError(''); setMessage('');
    try { const value = await authenticatedGet<TranslationBudgetStatus>(`${endpoint}?view=budget`); if (current()) received(value); }
    catch (reason) { if (current()) setError(problem(reason)); }
    finally { if (current()) setLoading(false); }
  }
  async function save() {
    if (!budget || saving || loading || dailyCents === null || monthlyCents === null) return;
    setSaving(true); setError(''); setMessage('');
    try {
      const value = await authenticatedPost<TranslationBudgetStatus>(endpoint, { action: 'budget', expectedUid: uid, expectedVersion: budget.version, dailyCents, monthlyCents });
      if (current()) { received(value); setMessage('Spending limits saved. They apply to new AI requests immediately.'); onSaved(); }
    } catch (reason) { if (current()) setError(problem(reason)); }
    finally { if (current()) setSaving(false); }
  }
  return <details className="translation-panel translation-budget-controls">
    <summary>AI spending limits{budget && <span>{money(budget.dailyLimit)}/day · {money(budget.monthlyLimit)}/month</span>}</summary>
    <p>Set one shared USD budget for all translation models, samples, covers and AI review. Save here to apply changes immediately.</p>
    {loading && <p role="status">Loading spending limits…</p>}
    {error && <p role="alert" className="translation-error">{error}</p>}
    {message && <p role="status" className="translation-notice">{message}</p>}
    <div className="translation-budget-form">
      <label>Daily AI limit (USD)<input inputMode="decimal" value={daily} maxLength={8} disabled={!budget || loading || saving} onChange={event => { setDaily(event.target.value); setMessage(''); }} /></label>
      <label>Monthly AI limit (USD)<input inputMode="decimal" value={monthly} maxLength={8} disabled={!budget || loading || saving} onChange={event => { setMonthly(event.target.value); setMessage(''); }} /></label>
    </div>
    {(dailyCents === null && daily !== '') || (monthlyCents === null && monthly !== '') ? <p className="translation-error">Enter USD amounts with up to two decimal places. Maximum {money(MAX_TRANSLATION_DAILY_CENTS / 100)}/day and {money(MAX_TRANSLATION_MONTHLY_CENTS / 100)}/month.</p> : null}
    {budget && <div className="translation-budget"><span>Used / reserved today<strong>{`$${budget.dailyUsed.toFixed(4)}`}</strong>{money(budget.dailyRemaining)} available</span><span>Used / reserved this month<strong>{`$${budget.monthlyUsed.toFixed(4)}`}</strong>{money(budget.monthlyRemaining)} available</span><span>Maximum per AI request<strong>{money(budget.requestLimit)}</strong></span></div>}
    {budget && (budget.dailyRemaining === 0 || budget.monthlyRemaining === 0) && <p className="translation-notice">New AI requests are paused at the current spending limit. Saved work remains available.</p>}
    <p className="translation-small">Set either limit to $0 to pause new AI requests. Both limits apply; the smaller remaining allowance controls spending. Changing a limit keeps today’s and this month’s usage. Already reserved requests may finish. Daily and monthly counters reset at midnight UTC on the next day or month.</p>
    <div className="translation-actions"><button type="button" className="translation-button translation-primary" disabled={!changed || loading || saving || dailyCents === null || monthlyCents === null} onClick={() => void save()}>{saving ? 'Saving limits…' : 'Save spending limits'}</button><button type="button" className="translation-button" disabled={loading || saving} onClick={() => void reload()}>Reload saved limits</button></div>
  </details>;
}
