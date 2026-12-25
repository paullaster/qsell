import { and, count, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { branches, paymentAttempts, paymentMethods, paymentProviderConfigs } from '@/server/db/drizzle/schema';
import { decryptCredentials, encryptCredentials, maskCredentials, stringFields } from '@/server/domains/payments/crypto';
import { darajaSettings, type DarajaSettings } from '@/server/domains/payments/daraja/config';
import { openKcbPublicKey } from '@/server/domains/payments/kcb/signature';
import { kcbBuniSettings, type KcbBuniSettings } from '@/server/domains/payments/kcb/settings';
import { DARAJA_OPERATIONS } from '@/server/domains/payments/daraja/operations';
import { ensureManualProvider } from '@/server/domains/payments/manual-provider';
import type { PaymentConfigRepository } from '@/server/domains/payments/repository';
import type { PaymentService } from '@/server/domains/payments/service';
import { PAYMENT_PROVIDER_META, type PaymentProviderCode, type PaymentProviderEnvironment } from '@/server/domains/payments/types';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { FinanceError, type FinanceContext } from './errors';

import { asRecord, has, isRecord, orElse } from '@/lib/values';
import type { FieldSpec } from '@/server/domains/payments/daraja/catalog';

export interface ProviderView {
  id: string;
  providerCode: PaymentProviderCode | 'manual';
  /** The name given to this connection. */
  label: string;
  /** What kind of service it is. */
  service: string;
  description: string;
  isSystem: boolean;
  isEnabled: boolean;
  environment: PaymentProviderEnvironment;
  apiBaseUrl: string;
  hasCredentials: boolean;
  maskedCredentials: Record<string, string> | null;
  capabilities: readonly string[];
  callbackUrl: string | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
  methods: { id: string; name: string; kind: string; enabled: boolean; branchName: string | null; channel: string | null }[];
  /** M-Pesa: how payments are confirmed, who may call us, which operations are on. */
  daraja: null | {
    settings: DarajaSettings;
    operations: { code: string; label: string; description: string; group: string; async: boolean; moneyOut: boolean; needsInitiator: boolean; needsMethod: boolean; internal: boolean; sandboxOnly: boolean; fields: FieldSpec[]; enabled: boolean; maxAmount: string | null }[];
    hasInitiator: boolean;
  };
  /** KCB Buni: whether its public key is saved, and how its notifications are accepted and placed. */
  kcb: null | { hasPublicKey: boolean; settings: KcbBuniSettings['ipn']; allowedCidrs: string[]; auth: KcbBuniSettings['auth'] };
}

const MANUAL_DESCRIPTION = 'For cash, cheques and bank deposits: no outside company, nothing to connect.';

/**
 * Payment providers: one connection to an outside service (or the built-in Manual one) with the
 * credentials every payment method under it shares. They belong to the company. The branch, bank
 * account, G/L account and paybill or till number are chosen on each payment method.
 */
/** The saved credentials as text fields; none when there are none, or they cannot be opened with the current key. */
function openCredentials(blob: Parameters<typeof decryptCredentials>[0]): Record<string, string> {
  try {
    return stringFields(decryptCredentials(blob));
  } catch {
    return {};
  }
}

export class PaymentProviderService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisions: DecisionLog,
    private readonly configs: PaymentConfigRepository,
    private readonly payments: PaymentService,
  ) {}

  private async load(companyId: string, id: string) {
    const row = await this.configs.getById(id);
    if (row?.companyId !== companyId) throw new FinanceError('NOT_FOUND', 'That provider does not exist.');
    return row;
  }

  private notSystem(row: { isSystem: boolean }) {
    if (row.isSystem) throw new FinanceError('SYSTEM_PROVIDER', 'The Manual provider is built in: it has nothing to configure and cannot be changed or deleted.');
  }

  async list(companyId: string, publicBaseUrl: string | null): Promise<ProviderView[]> {
    await ensureManualProvider(this.db, companyId);
    const rows = await this.configs.listByCompany(companyId);
    const methods = await this.db
      .select({ m: paymentMethods, branchName: branches.name })
      .from(paymentMethods)
      .leftJoin(branches, eq(branches.id, paymentMethods.branchId))
      .where(eq(paymentMethods.companyId, companyId))
      .orderBy(paymentMethods.sortOrder, paymentMethods.code);
    return rows.map((row) => {
      const manual = row.providerCode === 'manual';
      const code = row.providerCode as PaymentProviderCode;
      const meta = manual ? null : PAYMENT_PROVIDER_META[code];
      let masked: Record<string, string> | null = null;
      if (!manual) {
        try {
          masked = maskCredentials(decryptCredentials(row.credentialsEncrypted));
        } catch {
          masked = { _error: 'Saved credentials cannot be opened with the current key.' };
        }
      }
      const creds = openCredentials(row.credentialsEncrypted);
      const dj = row.providerCode === 'mpesa_daraja' ? darajaSettings(row.settings) : null;
      return {
        id: row.id,
        providerCode: row.providerCode,
        label: row.displayName,
        service: meta?.label ?? 'Manual',
        description: meta?.description ?? MANUAL_DESCRIPTION,
        isSystem: row.isSystem,
        isEnabled: row.isEnabled,
        environment: row.environment,
        apiBaseUrl: row.apiBaseUrl,
        hasCredentials: Boolean(row.credentialsEncrypted),
        maskedCredentials: masked,
        capabilities: manual ? [] : this.payments.capabilitiesOf(code),
        callbackUrl: meta && has(publicBaseUrl) ? `${publicBaseUrl.replace(/\/$/, '')}${meta.callbackPathPrefix}/<per-payment token>` : null,
        lastTestAt: row.lastTestAt ? row.lastTestAt.toISOString() : null,
        lastTestOk: row.lastTestOk,
        lastTestMessage: row.lastTestMessage,
        daraja: dj
          ? {
              settings: dj,
              operations: Object.values(DARAJA_OPERATIONS).map((o) => ({ code: o.code, label: o.label, description: o.description, group: o.group, async: o.async, moneyOut: o.moneyOut, needsInitiator: o.needsInitiator, needsMethod: o.needsMethod, internal: Boolean(o.internal), sandboxOnly: Boolean(o.sandboxOnly), fields: o.fields, enabled: dj.operations[o.code]?.enabled ?? false, maxAmount: dj.operations[o.code]?.maxAmount ?? null })),
              hasInitiator: Boolean(has(creds.initiatorName) && has(creds.initiatorPassword) && creds.certificate),
            }
          : null,
        kcb: row.providerCode === 'kcb_buni' ? { hasPublicKey: has(creds.ipnPublicKey), settings: kcbBuniSettings(row.settings).ipn, allowedCidrs: kcbBuniSettings(row.settings).security.allowedCidrs, auth: kcbBuniSettings(row.settings).auth } : null,
        methods: methods
          .filter((x) => x.m.providerId === row.id)
          .map((x) => ({ id: x.m.id, name: x.m.name, kind: x.m.kind, enabled: x.m.enabled, branchName: x.branchName, channel: has(x.m.channelNumber) ? `${x.m.channelKind ?? 'number'} ${x.m.channelNumber}` : null })),
      };
    });
  }

  async create(ctx: FinanceContext, input: { providerCode: PaymentProviderCode; displayName?: string; environment?: PaymentProviderEnvironment; apiBaseUrl?: string }) {
    const meta = PAYMENT_PROVIDER_META[input.providerCode];
    if (!Object.hasOwn(PAYMENT_PROVIDER_META, input.providerCode)) throw new FinanceError('SERVICE_UNKNOWN', 'Choose which service this provider connects to.');
    const environment = input.environment ?? 'staging';
    const url = (orElse(input.apiBaseUrl?.trim(), environment === 'production' ? meta.defaultProductionBaseUrl : meta.defaultStagingBaseUrl)).replace(/\/$/, '');
    if (!/^https:\/\//i.test(url)) throw new FinanceError('URL_INVALID', 'The provider address must start with https://.');
    const name = orElse(input.displayName?.trim(), meta.label);
    const [dup] = await this.db.select({ id: paymentProviderConfigs.id }).from(paymentProviderConfigs).where(and(eq(paymentProviderConfigs.companyId, ctx.companyId), sql`lower(${paymentProviderConfigs.displayName}) = lower(${name})`));
    if (dup) throw new FinanceError('DUPLICATE', `A provider named "${name}" already exists. Give this one a different name.`);
    const row = await this.configs.create({ companyId: ctx.companyId, providerCode: input.providerCode, displayName: name, environment, apiBaseUrl: url });
    await this.decisions.record({ companyId: ctx.companyId, subject: { type: 'payment_provider', id: row.id }, action: 'finance.payment_provider_created', actor: ctx.actor, inputs: { origin: ctx.origin }, outcome: { service: input.providerCode, name } });
    return { id: row.id };
  }

  async update(ctx: FinanceContext, id: string, input: { displayName?: string; environment?: PaymentProviderEnvironment; apiBaseUrl?: string }) {
    const row = await this.load(ctx.companyId, id);
    this.notSystem(row);
    const url = (input.apiBaseUrl ?? row.apiBaseUrl).trim().replace(/\/$/, '');
    if (!/^https:\/\//i.test(url)) throw new FinanceError('URL_INVALID', 'The provider address must start with https://.');
    const name = orElse(input.displayName?.trim(), row.displayName);
    if (name.toLowerCase() !== row.displayName.toLowerCase()) {
      const [dup] = await this.db.select({ id: paymentProviderConfigs.id }).from(paymentProviderConfigs).where(and(eq(paymentProviderConfigs.companyId, ctx.companyId), sql`lower(${paymentProviderConfigs.displayName}) = lower(${name})`));
      if (dup) throw new FinanceError('DUPLICATE', `A provider named "${name}" already exists.`);
    }
    await this.configs.update(id, { displayName: name, environment: input.environment ?? row.environment, apiBaseUrl: url });
    await this.decisions.record({ companyId: ctx.companyId, subject: { type: 'payment_provider', id }, action: 'finance.payment_provider_updated', actor: ctx.actor, inputs: { origin: ctx.origin, environment: input.environment ?? row.environment, apiBaseUrl: url } });
  }

  /**
   * The non-secret settings of a provider (how payments are confirmed, who may call us, which operations are on).
   * What is saved is the cleaned-up form, so nonsense never reaches the engine.
   */
  async updateSettings(ctx: FinanceContext, id: string, patch: Record<string, unknown>) {
    const row = await this.load(ctx.companyId, id);
    this.notSystem(row);
    const { darajaSettings } = await import('@/server/domains/payments/daraja/config');
    const merged: Record<string, unknown> = { ...row.settings };
    for (const [k, v] of Object.entries(patch)) merged[k] = isRecord(v) ? { ...asRecord(merged[k]), ...v } : v;
    // How KCB payments are verified has its own permission and its own method; an ordinary settings save never changes it.
    if (row.providerCode === 'kcb_buni') merged.ipn = { ...asRecord(merged.ipn), verification: kcbBuniSettings(row.settings).ipn.verification };
    const { engineSettings } = await import('@/server/domains/payments/engine/settings');
    const cleaners: Record<string, (raw: unknown) => { security: { allowedCidrs: string[] } }> = { mpesa_daraja: darajaSettings, kcb_buni: kcbBuniSettings };
    const clean = (cleaners[row.providerCode] ?? engineSettings)(merged);
    if (row.providerCode === 'kcb_buni' && 'auth' in patch) {
      const { auth } = kcbBuniSettings(merged);
      if (!auth.sameAsApi && auth.baseUrl === '') throw new FinanceError('AUTH_URL_INVALID', 'The auth base URL must be an https address, or choose "Same as the API base URL".');
    }
    for (const cidr of clean.security.allowedCidrs) {
      if (!/^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/.test(cidr)) throw new FinanceError('CIDR_INVALID', `"${cidr}" is not an address or range (use 1.2.3.4 or 1.2.3.0/24).`);
    }
    await this.configs.update(id, { settings: { ...merged, ...clean } });
    await this.decisions.record({ companyId: ctx.companyId, subject: { type: 'payment_provider', id }, action: 'finance.payment_provider_settings_changed', actor: ctx.actor, inputs: { origin: ctx.origin, changed: Object.keys(patch) } });
  }

  /**
   * How a KCB Buni payment is verified. The safe default counts a payment only after KCB or a bank statement confirms it.
   * The other choice counts a notice with a valid KCB signature from an allowed sender, so it needs KCB's public key and a list of senders.
   */
  async setKcbVerification(ctx: FinanceContext, id: string, mode: unknown) {
    const row = await this.load(ctx.companyId, id);
    this.notSystem(row);
    if (row.providerCode !== 'kcb_buni') throw new FinanceError('NOT_KCB', 'This setting belongs to KCB Buni.');
    if (mode !== 'confirmed_only' && mode !== 'signature_and_ip') throw new FinanceError('INVALID', 'Choose how KCB payments are verified.');
    const before = kcbBuniSettings(row.settings);
    if (mode === 'signature_and_ip') {
      const creds = openCredentials(row.credentialsEncrypted);
      if (!has(creds.ipnPublicKey)) throw new FinanceError('NO_PUBLIC_KEY', "Save KCB's public key first; without it no notice can be checked.");
      if (before.security.allowedCidrs.length === 0) throw new FinanceError('NO_SENDERS', "List KCB's sender addresses first; without them any sender could pass.");
    }
    if (before.ipn.verification === mode) return;
    await this.configs.update(id, { settings: { ...row.settings, ipn: { ...asRecord(row.settings.ipn), verification: mode } } });
    await this.decisions.record({ companyId: ctx.companyId, subject: { type: 'payment_provider', id }, action: 'finance.kcb_verification_changed', actor: ctx.actor, inputs: { origin: ctx.origin, before: before.ipn.verification }, outcome: { verification: mode } });
  }

  async setCredentials(ctx: FinanceContext, id: string, credentials: Record<string, string>) {
    const row = await this.load(ctx.companyId, id);
    this.notSystem(row);
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(credentials)) if (typeof v === 'string' && has(v.trim()) && !v.includes('•')) cleaned[k] = v.trim();
    if (Object.keys(cleaned).length === 0) throw new FinanceError('NOTHING_TO_SAVE', 'Enter at least one value to save.');
    if (row.providerCode === 'kcb_buni' && has(cleaned.ipnPublicKey)) {
      const opened = openKcbPublicKey(cleaned.ipnPublicKey);
      if (!opened.ok) throw new FinanceError('KEY_UNREADABLE', opened.reason);
    }
    const previous = decryptCredentials(row.credentialsEncrypted) ?? {};
    await this.configs.update(id, { credentialsEncrypted: encryptCredentials({ ...previous, ...cleaned }) });
    // Which fields changed is recorded; their values never are.
    await this.decisions.record({ companyId: ctx.companyId, subject: { type: 'payment_provider', id }, action: 'finance.payment_provider_credentials_set', actor: ctx.actor, inputs: { origin: ctx.origin, fields: Object.keys(cleaned) } });
  }

  async setEnabled(ctx: FinanceContext, id: string, enabled: boolean) {
    const row = await this.load(ctx.companyId, id);
    this.notSystem(row);
    if (enabled && !row.credentialsEncrypted) throw new FinanceError('NO_CREDENTIALS', 'Save the credentials and run "Test connection" before switching it on.');
    if (enabled && row.lastTestOk !== true) throw new FinanceError('NOT_TESTED', 'Run "Test connection" successfully before switching this provider on.');
    await this.configs.update(id, { isEnabled: enabled });
    await this.decisions.record({ companyId: ctx.companyId, subject: { type: 'payment_provider', id }, action: enabled ? 'finance.payment_provider_enabled' : 'finance.payment_provider_disabled', actor: ctx.actor, inputs: { origin: ctx.origin } });
  }

  async test(ctx: FinanceContext, id: string) {
    const row = await this.load(ctx.companyId, id);
    this.notSystem(row);
    const result = await this.payments.testConnection(id);
    await this.decisions.record({ companyId: ctx.companyId, subject: { type: 'payment_provider', id }, action: 'finance.payment_provider_tested', actor: ctx.actor, inputs: { origin: ctx.origin }, outcome: { ok: result.ok, message: result.message } });
    return { ok: result.ok, message: result.message, at: result.at.toISOString() };
  }

  async delete(ctx: FinanceContext, id: string) {
    const row = await this.load(ctx.companyId, id);
    this.notSystem(row);
    const [m] = await this.db.select({ n: count() }).from(paymentMethods).where(eq(paymentMethods.providerId, id));
    if ((m?.n ?? 0) > 0) throw new FinanceError('PROVIDER_IN_USE', `${m.n} payment method${m.n === 1 ? ' goes' : 's go'} through this provider. Move or delete ${m.n === 1 ? 'it' : 'them'} first.`);
    const [a] = await this.db.select({ n: count() }).from(paymentAttempts).where(eq(paymentAttempts.providerConfigId, id));
    if ((a?.n ?? 0) > 0) throw new FinanceError('PROVIDER_HAS_PAYMENTS', 'Customers have paid through this provider, so it is kept for the records. Switch it off instead.');
    await this.configs.remove(id);
    await this.decisions.record({ companyId: ctx.companyId, subject: { type: 'payment_provider', id }, action: 'finance.payment_provider_deleted', actor: ctx.actor, inputs: { origin: ctx.origin, name: row.displayName } });
  }
}
