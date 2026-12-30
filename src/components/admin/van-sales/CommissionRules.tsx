'use client';

import { useCurrencyNote } from '@/components/company-currency';
import { useId, useState } from 'react';
import { removeCommissionRuleAction, saveCommissionRuleAction, setCommissionOnAction } from '@/server/domains/van-sales/actions';
import type { CommissionScreen } from '@/server/domains/van-sales/commission';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Chip, Field, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { ReasonField, reasonReady, type ReasonValue } from '../settings/numbering/ReasonField';
import type { Choice } from '@/lib/payment-options';
import { COMMISSION_METHODS, METHOD_WORDS, type CommissionMethod } from '@/lib/van-sales/commission';

const NO_REASON: ReasonValue = { code: '', text: '' };

/** The switch for commission. Off until someone turns it on, and only with the permission that exists for this alone. */
export function CommissionSwitch({ screen, onScreen }: { screen: CommissionScreen; onScreen: (s: CommissionScreen) => void }) {
  const [reason, setReason] = useState<ReasonValue>(NO_REASON);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const flip = async () => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(setCommissionOnAction(!screen.enabled, screen.version, reason));
    setBusy(false);
    if (r.ok) {
      onScreen(r.data);
      setReason(NO_REASON);
    } else setNotice({ kind: 'error', text: r.error });
  };
  return (
    <section aria-label="Commission switch" className={`${cardClass} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-fg-strong">Pay reps commission</h2>
          <p className="text-sm text-fg-muted">Worked out once for each closed day, from what the day sold. Days that are not closed earn nothing yet.</p>
        </div>
        <Chip tone={screen.enabled ? 'green' : 'gray'}>{screen.enabled ? 'On' : 'Off'}</Chip>
      </div>
      <Message notice={notice} />
      <ReasonField value={reason} onChange={setReason} source="van-sales-reasons" />
      <button type="button" className={screen.enabled ? buttonClass : primaryClass} disabled={busy || !reasonReady(reason)} onClick={() => void flip()}>
        {screen.enabled ? 'Switch commission off' : 'Switch commission on'}
      </button>
    </section>
  );
}

/** How each rep is paid: a rule for one rep or for every rep without their own. */
export function CommissionRules({ screen, onScreen }: { screen: CommissionScreen; onScreen: (s: CommissionScreen) => void }) {
  const currencyNote = useCurrencyNote();
  const uid = useId();
  const [rep, setRep] = useState<Choice | null>(null);
  const [method, setMethod] = useState<CommissionMethod>('percent');
  const [rate, setRate] = useState('');
  const [strike, setStrike] = useState('');
  const [bonus, setBonus] = useState('');
  const [reason, setReason] = useState<ReasonValue>(NO_REASON);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const clear = () => {
    setRep(null);
    setMethod('percent');
    setRate('');
    setStrike('');
    setBonus('');
  };
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(saveCommissionRuleAction({ repId: rep?.id ?? null, method, rate: Number(rate), bonusStrikeRate: strike === '' ? null : Number(strike), bonusAmount: bonus === '' ? null : Number(bonus) }, reason));
    setBusy(false);
    if (r.ok) {
      onScreen(r.data);
      setReason(NO_REASON);
      clear();
      setNotice({ kind: 'ok', text: 'The rule is saved. Days already worked out keep the rule they were worked out by.' });
    } else setNotice({ kind: 'error', text: r.error });
  };
  const remove = async (id: string) => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(removeCommissionRuleAction(id, reason));
    setBusy(false);
    if (r.ok) {
      onScreen(r.data);
      setReason(NO_REASON);
    } else setNotice({ kind: 'error', text: r.error });
  };
  const change = (id: string) => {
    const rule = screen.rules.find((x) => x.id === id);
    if (rule === undefined) return;
    setRep(rule.repId === null ? null : { id: rule.repId, label: rule.repName ?? 'Rep' });
    setMethod(rule.method);
    setRate(String(rule.rate));
    setStrike(rule.bonusStrikeRate === null ? '' : String(rule.bonusStrikeRate));
    setBonus(rule.bonusAmount === null ? '' : String(rule.bonusAmount));
  };
  const ready = rate !== '' && reasonReady(reason) && (strike === '') === (bonus === '');
  return (
    <section aria-label="How reps are paid" className={`${cardClass} space-y-4`}>
      <h2 className="text-base font-bold text-fg-strong">How reps are paid</h2>
      <Message notice={notice} />
      {screen.rules.length === 0 ? (
        <p className="text-sm text-fg-muted" data-testid="rules-empty">No rule yet. A day with no rule to pay by earns nothing and is left until there is one.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line" aria-label="Rules">
          {screen.rules.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-testid="rule">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-fg-strong">{r.repName ?? 'Every rep without a rule of their own'}</p>
                <p className="text-sm text-fg-muted">{r.words}</p>
              </div>
              <div className="flex gap-2">
                <button type="button" className={buttonClass} onClick={() => change(r.id)}>Change</button>
                <InlineConfirm label={`Remove the rule for ${r.repName ?? 'every rep'}`} action="Remove" confirm="Remove it" busy={busy || !reasonReady(reason)} onConfirm={() => void remove(r.id)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <form aria-label="Set a rule" className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <ChoicePicker label="Rep (optional)" source="van-commission-reps" choice={rep} onChoice={setRep} placeholder="Every rep without a rule of their own" clearable />
        <div role="group" aria-label="How it is worked out" className="flex flex-wrap gap-2">
          {COMMISSION_METHODS.map((m) => <button key={m} type="button" aria-pressed={method === m} className={`${method === m ? primaryClass : buttonClass} min-h-11`} onClick={() => setMethod(m)}>{METHOD_WORDS[m]}</button>)}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id={`${uid}-rate`} label={method === 'percent' ? 'Percent of sales' : `Amount for each unit${currencyNote}`}><input id={`${uid}-rate`} type="number" inputMode="decimal" min={0} max={method === 'percent' ? 100 : undefined} step="any" className={fieldClass} value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
          <Field id={`${uid}-strike`} label="Bonus at a strike rate of (%)" hint="Optional"><input id={`${uid}-strike`} type="number" inputMode="decimal" min={0} max={100} step="any" className={fieldClass} value={strike} onChange={(e) => setStrike(e.target.value)} /></Field>
          <Field id={`${uid}-bonus`} label={`Bonus for the day${currencyNote}`} hint="Optional"><input id={`${uid}-bonus`} type="number" inputMode="decimal" min={0} step="any" className={fieldClass} value={bonus} onChange={(e) => setBonus(e.target.value)} /></Field>
        </div>
        <ReasonField value={reason} onChange={setReason} source="van-sales-reasons" />
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy || !ready}>{busy ? 'Saving…' : 'Save the rule'}</button>
          <button type="button" className={buttonClass} onClick={clear}>Clear</button>
        </div>
      </form>
    </section>
  );
}
