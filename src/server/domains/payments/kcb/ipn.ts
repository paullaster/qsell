import { and, eq, inArray } from 'drizzle-orm';
import { KCB_BUNI_CURRENCY } from '@/server/domains/payments/provider-currencies';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { paymentMethods, type PaymentMethodRow, type ProviderEventRow } from '@/server/db/drizzle/schema';
import type { DarajaC2b } from '../daraja/c2b';
import type { PlatformContexts } from '../engine/context';
import type { ProviderEventService } from '../engine/event-service';
import { ipAllowed, maskPhone, phoneFingerprint } from '../engine/redact';
import type { ProviderTransactionStore } from '../engine/transaction-store';
import { asKcbBuniCredentials } from '../types';
import { isTillShape, parseKcbIpn, type KcbIpn } from './ipn-parser';
import { kcbBuniSettings } from './settings';
import { verifyKcbSignature } from './signature';

import { asRecord, has, orElse } from '@/lib/values';

export interface KcbIpnRequest {
  providerId: string;
  secret: string;
  rawText: string;
  headers: Record<string, string>;
  sourceIp: string | null;
  https: boolean;
}

export interface KcbIpnReply {
  httpStatus: number;
  /** The acknowledgement KCB's portal shows: KCB's own message id, a status code as text and a message. */
  body: Record<string, unknown>;
}

/** KCB's own id for the message, given back as the transactionID as in every sample in its portal. Read loosely, before the body is trusted for anything else. */
function echoOf(rawText: string): string {
  const body = asRecord(safeJson(rawText));
  const id = isTillShape(body) ? asRecord(body.header).messageID : body.requestId;
  return typeof id === 'string' ? id.slice(0, 64) : '';
}

/** Both kinds of notice are answered the same flat way: "0" is received and any other value is a refusal. */
function answer(echo: string, httpStatus: number, ourId: string, ok: boolean): KcbIpnReply {
  return { httpStatus, body: { transactionID: has(echo) ? echo : ourId, statusCode: ok ? '0' : '1', statusMessage: ok ? 'Notification received successfully' : 'Not accepted' } };
}

/**
 * KCB Buni's Instant Payment Notification: money paid into one of our KCB accounts or tills is announced to us.
 *
 * What is done, in this order: whatever arrived is written down first (even when it is refused); the address secret, the transport,
 * the sender's address and the signature are checked; the body is read strictly; the payment is claimed under KCB's transaction
 * reference, once, however many times it is announced; and a payment that is signed, for the right amount and one of our own tills is kept as a claim.
 * It is counted only after it is verified (KCB's own confirmation or an uploaded bank statement), never on the notice alone. A refused
 * notification never reaches a customer's account. An answer of "received" is given only for what is written down.
 */
export class KcbBuniIpn {
  constructor(
    private readonly db: DrizzleDb,
    private readonly contexts: PlatformContexts,
    private readonly events: ProviderEventService,
    private readonly txs: ProviderTransactionStore,
    private readonly c2b: DarajaC2b,
  ) {}

  async ingest(input: KcbIpnRequest): Promise<KcbIpnReply> {
    const echo = echoOf(input.rawText);
    const received = (id: string): KcbIpnReply => answer(echo, 200, id, true);
    const refused = (httpStatus: number, id = ''): KcbIpnReply => answer(echo, httpStatus, id, false);
    let ctx;
    try {
      ctx = await this.contexts.forProvider(input.providerId);
    } catch {
      return refused(404);
    }
    if (ctx.provider.providerCode !== 'kcb_buni') return refused(404);
    const settings = kcbBuniSettings(ctx.settings);

    // Everything that can be decided without reading the body as a payment.
    let refusal: { code: string; reason: string; httpStatus: number } | null = null;
    if (!(await this.contexts.checkSecret(ctx.provider.id, input.secret))) {
      refusal = { code: 'BAD_SECRET', reason: 'The secret in the address is not this provider\'s.', httpStatus: 404 };
    } else {
      const guard = this.events.guard(settings, { sourceIp: input.sourceIp, size: Buffer.byteLength(input.rawText), https: input.https, requireHttps: ctx.provider.environment === 'production' });
      if (guard !== null) refusal = { ...guard, httpStatus: 403 };
      else {
        const check = verifyKcbSignature({ rawText: input.rawText, signature: headerValue(input.headers, 'signature'), publicKeyPem: asKcbBuniCredentials(ctx.credentials).ipnPublicKey ?? null, algorithm: settings.ipn.signatureAlgorithm });
        if (!check.ok) refusal = { code: check.code === 'NO_KEY' || check.code === 'KEY_UNREADABLE' ? `SIGNATURE_${check.code}` : check.code, reason: check.reason, httpStatus: 401 };
      }
    }
    const read = refusal === null ? parseKcbIpn(safeJson(input.rawText)) : null;

    const { event } = await this.events.record({
      companyId: ctx.companyId,
      providerId: ctx.provider.id,
      kind: 'kcb_ipn',
      sourceIp: input.sourceIp,
      headers: input.headers,
      rawText: input.rawText,
      claim: read?.ok === true ? claimOf(read.ipn) : null,
      rejected: refusal ?? undefined,
      // The account balance is the business's own and is not needed to count a payment.
      dropKeys: ['balance'],
    });
    if (refusal !== null) return refused(refusal.httpStatus, refusal.code === 'BAD_SECRET' ? '' : event.id);

    // The sender is now known to be KCB. What it said may still be unusable: that is kept for a person, and acknowledged so it is not resent for nothing.
    if (read?.ok !== true) {
      await this.events.setState(event.id, 'mismatch', { failureCode: read?.code ?? 'UNREADABLE', failureReason: read?.reason ?? 'The notification could not be read.' });
      return received(event.id);
    }
    try {
      await this.count(event, read.ipn, ctx.provider.id, ctx.companyId, orElse(asKcbBuniCredentials(ctx.credentials).orgShortCode, null), settings.ipn.autoAllocate, settings.ipn.verification === 'signature_and_ip' && settings.security.allowedCidrs.length > 0 && ipAllowed(input.sourceIp, settings.security.allowedCidrs));
    } catch (error) {
      // Nothing is lost: the notification is written down. KCB is told to try again and the same reference is counted once.
      console.error('[payments] a KCB notification could not be counted', error instanceof Error ? error.message : error);
      return refused(503, event.id);
    }
    return received(event.id);
  }

  /**
   * The address to give KCB for notifications. Made for one company's provider and shown only to someone who may edit providers.
   * The secret in it is made the first time it is asked for.
   */
  async address(companyId: string, providerId: string): Promise<string> {
    const ctx = await this.contexts.forProvider(providerId);
    if (ctx.companyId !== companyId || ctx.provider.providerCode !== 'kcb_buni') throw new Error('That is not a KCB Buni provider of this company.');
    if (!has(ctx.publicBaseUrl)) throw new Error("Set the company's public address first (Settings → Payments); KCB needs it to send notifications.");
    return `${ctx.publicBaseUrl}/api/hooks/pay/ipn/${ctx.provider.id}/${await this.contexts.callbackSecret(providerId)}`;
  }

  /** The method (paybill, till or account) a payment to this number belongs to. A till number wins over the organisation's. */
  private async methodFor(providerId: string, ipn: KcbIpn): Promise<PaymentMethodRow | null> {
    // A till notice names no till, so the address secret is all that says which provider it is for. It is counted only when that
    // provider has one enabled till or paybill; with several, nothing proves which one was paid.
    if (ipn.shape === 'till') {
      const all = await this.db.select().from(paymentMethods).where(and(eq(paymentMethods.providerId, providerId), eq(paymentMethods.enabled, true)));
      return all.length === 1 ? (all[0] ?? null) : null;
    }
    const codes = [ipn.tillNumber, ipn.organizationShortCode].filter(has);
    const rows = await this.db.select().from(paymentMethods).where(and(eq(paymentMethods.providerId, providerId), eq(paymentMethods.enabled, true), inArray(paymentMethods.channelNumber, codes)));
    return rows.find((m) => m.channelNumber === ipn.tillNumber) ?? rows.find((m) => m.channelNumber === ipn.organizationShortCode) ?? null;
  }

  /**
   * `proven` is true only when the company chose to count on the signature and the sender is on its list of allowed addresses.
   * Otherwise the payment stays a claim until KCB or a bank statement confirms it.
   */
  private async count(event: ProviderEventRow, ipn: KcbIpn, providerId: string, companyId: string, orgShortCode: string | null, autoAllocate: 'off' | 'by_customer_number', proven: boolean): Promise<void> {
    const reference = ipn.transactionReference;
    const fail = async (code: string, reason: string): Promise<void> => {
      await this.events.setState(event.id, 'mismatch', { failureCode: code, failureReason: reason, platformReference: reference });
    };
    if (ipn.currency !== KCB_BUNI_CURRENCY) {
      await fail('CURRENCY_NOT_SUPPORTED', `The payment is in ${ipn.currency}; only Kenyan shillings are counted from a notification.`);
      return;
    }
    const method = await this.methodFor(providerId, ipn);
    if (ipn.shape === 'till' && method === null) {
      await fail('TILL_NOT_IDENTIFIED', 'This notification does not say which till or paybill was paid, and this provider does not have exactly one. Match it to the right one by hand.');
      return;
    }
    const shortcode = method?.channelNumber ?? (has(orgShortCode) && [ipn.tillNumber, ipn.organizationShortCode].includes(orgShortCode) ? orgShortCode : null);
    if (!has(shortcode)) {
      await fail('UNKNOWN_SHORTCODE', `${ipn.tillNumber ?? ipn.organizationShortCode ?? 'The number given'} is not one of this provider's tills or accounts.`);
      return;
    }

    const { row, created, amountDiffers } = await this.txs.claim({
      companyId,
      providerId,
      methodId: method?.id ?? null,
      kind: 'kcb_ipn',
      platformReference: reference,
      amount: (ipn.amountCents / 100).toFixed(2),
      currency: ipn.currency,
      payerMasked: has(ipn.customerMobile) ? maskPhone(ipn.customerMobile) : null,
      payerHash: has(ipn.customerMobile) && ipn.customerMobile.replace(/\D/g, '').length >= 9 ? phoneFingerprint(ipn.customerMobile) : null,
      payerName: ipn.customerName,
      shortcode,
      accountReference: ipn.customerReference,
      occurredAt: ipn.occurredAt,
    });
    if (amountDiffers) {
      await fail('REFERENCE_REUSED', `Transaction ${reference} was already recorded for a different amount.`);
      return;
    }
    if (created) {
      await this.txs.addEvidence(row.id, { requestId: ipn.requestId, channelCode: ipn.channelCode, creditAccountIdentifier: ipn.creditAccountIdentifier, narration: ipn.narration, signature: 'valid' }, 'kcb_signature');
    }
    // A signature proves KCB sent the notice, not that the money reached the account. The payment stays a claim until KCB's own
    // verification, or an uploaded bank statement, confirms it; counting it on the notice alone is refused.
    const open = row.state === 'claimed' || row.state === 'verified';
    if (!created && !(proven && open)) {
      await this.events.setState(event.id, 'ignored', { platformReference: reference, amount: (ipn.amountCents / 100).toFixed(2), failureCode: 'DUPLICATE', failureReason: 'This transaction was already announced; nothing was counted twice.' });
      return;
    }
    if (proven) {
      const settled = await this.c2b.settleProven(row.id, 'kcb_signature', autoAllocate);
      await this.events.setState(event.id, 'verified', { platformReference: reference, amount: (ipn.amountCents / 100).toFixed(2), failureCode: created ? null : 'DUPLICATE', failureReason: created ? null : `Announced again; ${settled.state === 'consumed' ? 'it was already counted' : 'the earlier announcement is now finished'}.` });
      return;
    }
    await this.txs.setState(row.id, 'claimed', { failureCode: 'AWAITING_VERIFICATION', failureReason: 'KCB signed this notice, but a signature does not prove the money arrived. It is counted when KCB confirms it or an uploaded bank statement shows it.' });
    await this.events.setState(event.id, 'awaiting_verification', { platformReference: reference, amount: (ipn.amountCents / 100).toFixed(2) });
  }
}

function headerValue(headers: Record<string, string>, name: string): string | null {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  return key === undefined ? null : (headers[key] ?? null);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** What the body claims, kept beside the event: the payer only as a masked number. */
function claimOf(ipn: KcbIpn): Record<string, unknown> {
  return { kind: 'kcb_ipn', platformReference: ipn.transactionReference, requestId: ipn.requestId, amountCents: ipn.amountCents, currency: ipn.currency, shortcode: ipn.tillNumber ?? ipn.organizationShortCode, accountReference: ipn.customerReference, payerMasked: has(ipn.customerMobile) ? maskPhone(ipn.customerMobile) : null, occurredAt: ipn.occurredAt?.toISOString() ?? null };
}
