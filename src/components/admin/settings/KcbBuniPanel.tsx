'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { useId, useState } from 'react';
import { kcbIpnAddressAction, saveKcbVerificationAction, saveProviderSettingsAction } from '@/server/domains/payments/activity-actions';
import type { paymentSetupAction } from '@/server/domains/finance/payment-setup-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { ALLOCATION_MODES, KCB_VERIFICATION_MODES, SIGNATURE_ALGORITHMS, labelOf, type Choice } from '@/lib/payment-options';
import { parseAddressList } from '@/lib/mpesa-settings-form';
import { Chip, Field, Message, buttonClass, fieldClass, primaryClass, type Notice, attempt } from '../finance/ui';

type Setup = Extract<Awaited<ReturnType<typeof paymentSetupAction>>, { ok: true }>['data'];
type Kcb = NonNullable<Setup['providers'][number]['kcb']>;

const pick = (list: readonly Choice[], id: string): Choice => ({ id, label: labelOf(list, id) ?? id });

/** Where KCB Buni sends payment notifications, and how they are accepted and placed. */
export function KcbBuniPanel({ providerId, label, apiBaseUrl, kcb, canEdit, canSetVerification, onChanged }: { providerId: string; label: string; apiBaseUrl: string; kcb: Kcb; canEdit: boolean; canSetVerification: boolean; onChanged: (text?: string) => void }) {
  const uid = useId();
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState<string | null>(null);
  const [algorithm, setAlgorithm] = useState<Choice | null>(pick(SIGNATURE_ALGORITHMS, kcb.settings.signatureAlgorithm));
  const [auto, setAuto] = useState<Choice | null>(pick(ALLOCATION_MODES, kcb.settings.autoAllocate));
  const [sameAuth, setSameAuth] = useState(kcb.auth.sameAsApi);
  const [authUrl, setAuthUrl] = useState(kcb.auth.baseUrl);
  const [authNotice, setAuthNotice] = useState<Notice>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [cidrs, setCidrs] = useState(kcb.allowedCidrs.join('\n'));
  const [verification, setVerification] = useState<Choice | null>(pick(KCB_VERIFICATION_MODES, kcb.settings.verification));
  const [verifyNotice, setVerifyNotice] = useState<Notice>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);

  const saveVerification = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setVerifyBusy(true);
    setVerifyNotice(null);
    const r = await attempt(saveKcbVerificationAction(providerId, verification?.id ?? 'confirmed_only'));
    setVerifyBusy(false);
    if (!r.ok) {
      setVerifyNotice({ kind: 'error', text: r.error });
      return;
    }
    setVerifyNotice({ kind: 'ok', text: 'How KCB payments are verified is saved.' });
    onChanged();
  };

  const showAddress = async () => {
    setNotice(null);
    const r = await attempt(kcbIpnAddressAction(providerId));
    if (!r.ok) {
      setNotice({ kind: 'error', text: r.error });
      return;
    }
    setAddress(r.data.url);
  };

  const saveAuth = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthNotice(null);
    const r = await attempt(saveProviderSettingsAction(providerId, { auth: { sameAsApi: sameAuth, baseUrl: authUrl.trim() } }));
    setAuthBusy(false);
    if (!r.ok) {
      setAuthNotice({ kind: 'error', text: r.error });
      return;
    }
    setAuthNotice({ kind: 'ok', text: 'Auth base URL saved.' });
    onChanged();
  };

  const save = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const r = await attempt(saveProviderSettingsAction(providerId, { security: { allowedCidrs: parseAddressList(cidrs) }, ipn: { signatureAlgorithm: algorithm?.id ?? 'RSA-SHA256', autoAllocate: auto?.id ?? 'off' } }));
    setBusy(false);
    if (!r.ok) {
      setNotice({ kind: 'error', text: r.error });
      return;
    }
    setNotice({ kind: 'ok', text: 'KCB notification settings saved.' });
    onChanged();
  };

  return (
    <>
    <form onSubmit={(e) => void saveAuth(e)} className="space-y-3 border-t border-line pt-4" aria-label={`Auth base URL for ${label}`}>
      <h4 className="text-sm font-bold text-fg-strong">Auth base URL</h4>
      <Message notice={authNotice} />
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input type="checkbox" checked={sameAuth} onChange={(e) => setSameAuth(e.target.checked)} disabled={!canEdit} className="h-5 w-5 rounded border-line-strong" />
        Same as the API base URL ({apiBaseUrl})
      </label>
      {sameAuth ? null : (
        <Field id={`${uid}-auth`} label="Auth base URL" hint="Where KCB gives out access tokens, for example https://accounts.buni.kcbgroup.com. /oauth2/token is added to it.">
          <input id={`${uid}-auth`} type="url" value={authUrl} onChange={(e) => setAuthUrl(e.target.value)} className={fieldClass} placeholder="https://" disabled={!canEdit} required />
        </Field>
      )}
      {canEdit ? <button type="submit" className={primaryClass} disabled={authBusy}>Save auth base URL</button> : null}
    </form>
    <form onSubmit={(e) => void save(e)} className="space-y-4 border-t border-line pt-4" aria-label={`Payment notification settings for ${label}`}>
      <h4 className="flex flex-wrap items-center gap-2 text-sm font-bold text-fg-strong">Payment notifications {kcb.hasPublicKey ? <Chip tone="green">KCB key saved</Chip> : <Chip tone="red">KCB key not saved</Chip>}</h4>
      {kcb.hasPublicKey ? null : <LiveRegion as="p" className="text-xs text-red-700" kind="status" data-quiet>No notification is accepted until KCB&apos;s public key is saved above. Each one is refused and kept in the payment activity.</LiveRegion>}
      <Message notice={notice} />
      <div className="space-y-2 text-xs">
        <p className="text-fg-muted">Give KCB this address as the notification address of each till or account.</p>
        {address === null ? (
          <button type="button" className={buttonClass} onClick={() => void showAddress()} disabled={!canEdit}>Show the notification address</button>
        ) : (
          <p className="break-all rounded-lg border border-line bg-surface-sunken/60 p-2 font-mono" data-testid="kcb-ipn-address">{address}</p>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <ChoicePicker label="Signature" source="kcb-signature-algorithms" choice={algorithm} onChoice={setAlgorithm} clearable={false} required disabled={!canEdit} />
        <ChoicePicker label="Once a payment arrives" source="mpesa-allocation-modes" choice={auto} onChoice={setAuto} clearable={false} required disabled={!canEdit} />
        <Field id={`${uid}-ip`} label="Only these addresses (one per line)" hint="Empty accepts every address; the signature is still checked.">
          <textarea id={`${uid}-ip`} rows={3} value={cidrs} onChange={(e) => setCidrs(e.target.value)} className={`${fieldClass} font-mono text-xs`} disabled={!canEdit} />
        </Field>
      </div>
      {canEdit ? <button type="submit" className={primaryClass} disabled={busy}>Save notification settings</button> : null}
    </form>
    <form onSubmit={(e) => void saveVerification(e)} className="space-y-3 border-t border-line pt-4" aria-label={`How KCB payments are verified for ${label}`}>
      <h4 className="text-sm font-bold text-fg-strong">When a KCB payment is counted</h4>
      <Message notice={verifyNotice} />
      <p className="text-xs text-fg-muted">A payment that is not confirmed is kept as unverified and cannot be posted. The second choice counts it as soon as the notice carries KCB&apos;s valid signature and comes from an address listed above.</p>
      <div className="max-w-xl">
        <ChoicePicker label="Count a payment" source="kcb-verification-modes" choice={verification} onChoice={setVerification} clearable={false} required disabled={!canSetVerification} />
      </div>
      {canSetVerification ? <button type="submit" className={primaryClass} disabled={verifyBusy}>Save</button> : <p className="text-xs text-fg-muted" data-quiet>Changing this needs its own permission.</p>}
    </form>
    </>
  );
}
