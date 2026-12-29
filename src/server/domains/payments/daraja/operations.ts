import { randomUUID } from 'node:crypto';
import { DARAJA_CURRENCY } from '@/server/domains/payments/provider-currencies';
import { eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { paymentMethods, paymentProviderConfigs, type PaymentMethodRow, type ProviderOperationRow } from '@/server/db/drizzle/schema';
import type { PlatformContexts } from '../engine/context';
import type { PaymentJobs } from '../engine/jobs';
import type { ProviderOperationService } from '../engine/operation-service';
import type { PlatformContext } from '../engine/types';
import { DarajaClient, darajaFailure } from './client';
import { type DarajaOperationCode, operationInfo } from './catalog';
import { darajaSettings, OPERATION_DEFAULTS } from './config';
import { parseAsyncResult, parseRatiba, receiptFromParams, resultParameters } from './parsers';
import { darajaTimestamp, looksLikeReceipt, securityCredential, stkPassword, toMsisdn } from './security';

import { asRecord, emptyToNull, firstFilled, has, orElse, readText, toList } from '@/lib/values';

export { DARAJA_OPERATIONS, MONEY_OUT_OPERATIONS, validateOperationInput, type DarajaOperationCode, type OperationInfo, type FieldSpec } from './catalog';

export interface StartOperation {
  providerId: string;
  methodId?: string | null;
  operation: DarajaOperationCode;
  input: Record<string, unknown>;
  /** The same key twice is the same operation. Defaults to a fresh one. */
  idempotencyKey?: string;
  subject?: { type: string; id: string } | null;
  requestedBy?: string | null;
  origin?: Record<string, unknown>;
}

export class OperationRefused extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}


/** Did Safaricom accept this request? Each operation answers in its own shape. */
export function acceptance(operation: DarajaOperationCode, body: Record<string, unknown>): { ok: true } | { ok: false; code: string; reason: string } {
  const text = (k: string) => (body[k] === undefined || body[k] === null ? '' : readText(body[k]));
  const refused = (code: string, fallback: string) => ({ ok: false as const, code: orElse(code, 'REFUSED'), reason: (firstFilled(text('ResponseDescription'), text('errorMessage'), text('resmsg')) ?? fallback) });
  switch (operation) {
    case 'pull_register':
      return ['1000', '1001'].includes(text('ResponseStatus')) ? { ok: true } : refused(text('ResponseStatus'), 'The registration was refused.');
    case 'pull_query':
      // 1000 = transactions, 1001 = none in the period; both are answers.
      return !has(text('ResponseCode')) || ['0', '1000', '1001'].includes(text('ResponseCode')) ? { ok: true } : refused(text('ResponseCode'), 'The query was refused.');
    case 'b2b_express':
      return text('code') === '0' ? { ok: true } : refused(text('code'), orElse(text('status'), 'The prompt could not be sent.'));
    case 'bill_optin':
    case 'bill_update_optin':
    case 'bill_invoice':
    case 'bill_invoice_bulk':
    case 'bill_cancel':
    case 'bill_cancel_bulk':
    case 'bill_acknowledge':
      return text('rescode') === '200' ? { ok: true } : { ok: false, code: orElse(text('rescode'), 'REFUSED'), reason: (firstFilled(text('resmsg'), text('Status_Message')) ?? 'Bill Manager did not accept the request.') };
    case 'ratiba_create': {
      // Ratiba answers in its own shape: a header with a code of 200 when the request was taken in.
      const header = asRecord(body.ResponseHeader ?? body.responseHeader);
      const code = readText(header.responseCode, '');
      return code === '200' ? { ok: true } : { ok: false, code: orElse(code, 'REFUSED'), reason: orElse(readText(header.responseDescription, header.ResultDesc, ''), 'The standing order was not accepted.') };
    }
    case 'qr_generate':
      return has(text('QRCode')) ? { ok: true } : refused(text('ResponseCode'), 'No QR code came back.');
    case 'account_balance':
    case 'b2b_buygoods':
    case 'b2b_paybill':
    case 'b2c':
    case 'b2c_topup':
    case 'b2pochi':
    case 'c2b_register_urls':
    case 'c2b_simulate':
    case 'reversal':
    case 'stk_push':
    case 'stk_query':
    case 'tax_remittance':
    case 'transaction_status':
      return text('ResponseCode') === '0' ? { ok: true } : refused(text('ResponseCode'), 'Safaricom did not accept the request.');
  }
}

const RESEND_SECONDS = [10, 30, 90, 300, 900];
const ASYNC_WAIT_SECONDS = 600;

/** The addresses Safaricom calls us on. The secret is the provider's; the words in the path avoid what Safaricom refuses. */
export function callbackUrl(ctx: PlatformContext, secret: string, kind: 'c2b-confirm' | 'c2b-validate' | 'result' | 'timeout' | 'express' | 'bill' | 'pull' | 'ratiba'): string {
  if (!has(ctx.publicBaseUrl)) throw new OperationRefused('NO_PUBLIC_URL', "Set the company's public address first (Settings → Payments); Safaricom needs it to call back.");
  return `${ctx.publicBaseUrl}/api/hooks/pay/${ctx.provider.id}/${kind}/${secret}`;
}

/**
 * Runs Daraja operations: checks they are allowed, writes them down before sending, sends them with
 * the same id however many times it takes, and finishes them from the platform's answer. Whatever
 * happens, the operation row says where it stands and why.
 */
/** Where an operation stands once its reply is read: waiting for a check, done, or failed. */
function finalStatus(awaitingCheck: boolean, ok: boolean): 'accepted' | 'succeeded' | 'failed' {
  if (awaitingCheck) return 'accepted';
  return ok ? 'succeeded' : 'failed';
}

export class DarajaOperations {
  constructor(
    private readonly db: DrizzleDb,
    private readonly ops: ProviderOperationService,
    private readonly contexts: PlatformContexts,
    private readonly jobs: PaymentJobs,
  ) {}

  private async method(id: string | null | undefined): Promise<PaymentMethodRow | null> {
    if (!has(id)) return null;
    const [m] = await this.db.select().from(paymentMethods).where(eq(paymentMethods.id, id));
    return m ?? null;
  }

  /** Checks that the operation may run, writes it down, and sends it. Returns the row as it stands after the first send. */
  async start(input: StartOperation): Promise<{ op: ProviderOperationRow; created: boolean }> {
    const info = operationInfo(input.operation);
    if (info === undefined) throw new OperationRefused('UNKNOWN_OPERATION', `"${input.operation}" is not something this provider can do.`);
    const ctx = await this.contexts.forProvider(input.providerId);
    if (ctx.provider.providerCode !== 'mpesa_daraja') throw new OperationRefused('WRONG_PROVIDER', 'That provider is not an M-Pesa (Daraja) connection.');
    const settings = darajaSettings(ctx.settings);
    if ((settings.operations[input.operation]?.enabled ?? OPERATION_DEFAULTS[input.operation]) !== true) {
      throw new OperationRefused('OPERATION_OFF', `${info.label} is switched off for this provider (Settings → Payments).`);
    }
    if (info.sandboxOnly === true && ctx.provider.environment === 'production') throw new OperationRefused('SANDBOX_ONLY', `${info.label} only exists on Safaricom's testing environment.`);
    const amount = typeof input.input.amount === 'string' || typeof input.input.amount === 'number' ? String(input.input.amount) : null;
    const max = settings.operations[input.operation]?.maxAmount;
    if (has(amount) && has(max) && Number(amount) > Number(max)) throw new OperationRefused('OVER_LIMIT', `${info.label} is limited to ${max} per request for this provider.`);
    if (info.moneyOut) throw new OperationRefused('USE_REQUEST', `${info.label} moves money out, so it is requested and approved first, not run directly.`);
    if (info.needsInitiator) this.initiator(ctx); // refuse now, in words, not after it is written down
    const method = await this.method(input.methodId);
    if (has(input.methodId) && (method?.providerId !== input.providerId)) throw new OperationRefused('METHOD_MISMATCH', 'That payment method does not go through this provider.');

    const originatorId = randomUUID();
    const { op, created } = await this.ops.create({
      companyId: ctx.companyId,
      providerId: input.providerId,
      methodId: input.methodId ?? null,
      operation: input.operation,
      idempotencyKey: input.idempotencyKey ?? `${input.operation}:${randomUUID()}`,
      originatorId,
      subjectType: input.subject?.type ?? null,
      subjectId: input.subject?.id ?? null,
      amount,
      currency: DARAJA_CURRENCY,
      input: input.input,
      requestedBy: input.requestedBy ?? null,
      origin: input.origin ?? {},
      status: 'queued',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    if (!created) return { op, created: false };
    await this.send(op.id);
    return { op: (await this.ops.get(op.id)), created: true };
  }

  private initiator(ctx: PlatformContext) {
    const c = ctx.credentials;
    if (!has(c.initiatorName?.trim()) || !has(c.initiatorPassword) || !has(c.certificate?.trim())) {
      throw new OperationRefused('NO_INITIATOR', "This needs the M-Pesa API operator's name and password and Safaricom's certificate. Save them on the provider (Settings → Payments).");
    }
    return { name: c.initiatorName.trim(), credential: securityCredential(c.initiatorPassword, c.certificate) };
  }

  /** Builds and sends one operation. Safe to call again for the same operation: it sends the same originator id. */
  async send(opId: string): Promise<void> {
    const op = await this.ops.get(opId);
    if (!op || !['queued', 'submitted'].includes(op.status)) return;
    const ctx = await this.contexts.forProvider(op.providerId);
    const client = new DarajaClient(ctx);
    const settings = darajaSettings(ctx.settings);
    const method = await this.method(op.methodId);
    await this.ops.bumpAttempts(op.id);
    let built: { path: string; body: unknown; method?: 'GET' | 'POST' };
    try {
      built = await this.build(op, ctx, settings, method);
    } catch (error) {
      const code = error instanceof OperationRefused ? error.code : 'BUILD_FAILED';
      await this.ops.update(op.id, { status: 'failed', failureCode: code, failureReason: error instanceof Error ? error.message : 'The request could not be built.' });
      return;
    }
    await this.ops.update(op.id, { status: 'submitted', request: (built.body ?? {}) as Record<string, unknown> });
    const res = await client.request(op.operation, built.method ?? 'POST', built.path, built.body, { operationId: op.id });
    const failure = darajaFailure(res);
    const info = operationInfo(op.operation);
    if (failure) {
      // Safaricom already has this exact request: it is as good as accepted, and its answer will come.
      if (failure.duplicate) {
        await this.ops.update(op.id, { status: 'accepted', response: res.json ?? {}, nextAttemptAt: new Date(Date.now() + ASYNC_WAIT_SECONDS * 1000) });
        return;
      }
      const fresh = (await this.ops.get(op.id));
      // Sending a customer prompt twice would ask them to pay twice, and we cannot tell whether an unanswered one arrived.
      // Only B2C is de-duplicated by Safaricom (on the originator id). Any other payout sent twice could pay twice.
      const unsafeToRepeat = op.operation === 'stk_push' || (info?.moneyOut === true && op.operation !== 'b2c' && op.operation !== 'b2pochi');
      if (failure.retryable && !unsafeToRepeat && fresh.attempts < RESEND_SECONDS.length + 1) {
        const wait = RESEND_SECONDS[Math.min(fresh.attempts - 1, RESEND_SECONDS.length - 1)];
        await this.ops.update(op.id, { status: 'queued', failureCode: failure.code, failureReason: failure.message, response: res.json ?? {}, nextAttemptAt: new Date(Date.now() + wait * 1000) });
        await this.jobs.sendOperation(op.id, wait);
        return;
      }
      await this.ops.update(op.id, { status: 'failed', failureCode: failure.code, failureReason: failure.message, response: res.json ?? {} });
      return;
    }
    const body = res.json ?? {};
    const verdict = acceptance(op.operation as DarajaOperationCode, body);
    if (!verdict.ok) {
      await this.ops.update(op.id, { status: 'failed', failureCode: verdict.code, failureReason: verdict.reason, response: body });
      return;
    }
    if (info?.async === true) {
      await this.ops.update(op.id, {
        status: 'accepted',
        response: body,
        conversationId: emptyToNull(readText(body.ConversationID, body.CheckoutRequestID, asRecord(body.ResponseHeader ?? body.responseHeader).responseRefID, '')),
        nextAttemptAt: new Date(Date.now() + ASYNC_WAIT_SECONDS * 1000),
        failureCode: null,
        failureReason: null,
      });
      return;
    }
    await this.finishSync(op, body, ctx);
  }

  /** What each synchronous operation does with a good answer. */
  private async finishSync(op: ProviderOperationRow, body: Record<string, unknown>, ctx: PlatformContext) {
    const result: Record<string, unknown> = { ...body };
    if (op.operation === 'pull_register') {
      const code = readText(body.ResponseStatus, body.ResponseCode, '');
      if (code === '1000' || code === '1001') {
        const settings = { ...ctx.settings, pull: { ...asRecord(ctx.settings.pull), registered: true, nominatedNumber: readText((op.input).nominatedNumber, '') } };
        await this.db.update(paymentProviderConfigs).set({ settings, updatedAt: new Date() }).where(eq(paymentProviderConfigs.id, op.providerId));
      } else {
        await this.ops.update(op.id, { status: 'failed', failureCode: orElse(code, 'REGISTER_FAILED'), failureReason: readText(body.ResponseDescription, 'Registration was refused.'), response: body });
        return;
      }
    }
    if (op.operation === 'c2b_register_urls' && readText(body.ResponseCode, '0') !== '0') {
      await this.ops.update(op.id, { status: 'failed', failureCode: String(body.ResponseCode), failureReason: readText(body.ResponseDescription, 'Registration was refused.'), response: body });
      return;
    }
    await this.ops.update(op.id, { status: 'succeeded', response: body, result, platformReference: null, failureCode: null, failureReason: null });
  }

  /** Builds the request for one operation from its stored input. Secrets are made here and never stored. */
  private async build(op: ProviderOperationRow, ctx: PlatformContext, settings: ReturnType<typeof darajaSettings>, method: PaymentMethodRow | null): Promise<{ path: string; body: unknown; method?: 'GET' | 'POST' }> {
    const input = op.input;
    const creds = ctx.credentials;
    const now = ctx.now();
    const shortcode = readText(input.shortcode, method?.channelNumber, creds.shortcode, '').trim();
    switch (op.operation as DarajaOperationCode) {
      case 'stk_push': {
        if (!has(creds.shortcode?.trim()) || !has(creds.passkey?.trim())) throw new OperationRefused('NO_CREDENTIALS', 'M-Pesa Express needs the business shortcode and passkey.');
        const phone = toMsisdn(readText(input.phone, ''));
        if (!has(phone)) throw new OperationRefused('PHONE_INVALID', 'The phone number is not a Kenyan mobile number.');
        const ts = darajaTimestamp(now);
        const amount = Math.max(1, Math.round(Number(input.amount)));
        return {
          path: '/mpesa/stkpush/v1/processrequest',
          body: {
            BusinessShortCode: creds.shortcode.trim(),
            Password: stkPassword(creds.shortcode.trim(), creds.passkey.trim(), ts),
            Timestamp: ts,
            TransactionType: orElse(creds.transactionType, 'CustomerPayBillOnline'),
            Amount: amount,
            PartyA: phone,
            // A till payment names the till (PartyB); a paybill payment names the paybill.
            PartyB: readText(input.partyB, method?.channelNumber, creds.shortcode).trim(),
            PhoneNumber: phone,
            CallBackURL: String(input.callbackUrl),
            AccountReference: readText(input.accountReference, '').slice(0, 12),
            TransactionDesc: readText(input.description, 'Payment').slice(0, 13),
          },
        };
      }
      case 'stk_query': {
        if (!has(creds.shortcode?.trim()) || !has(creds.passkey?.trim())) throw new OperationRefused('NO_CREDENTIALS', 'Checking an STK Push needs the business shortcode and passkey.');
        const ts = darajaTimestamp(now);
        return {
          path: '/mpesa/stkpushquery/v1/query',
          body: { BusinessShortCode: creds.shortcode.trim(), Password: stkPassword(creds.shortcode.trim(), creds.passkey.trim(), ts), Timestamp: ts, CheckoutRequestID: String(input.checkoutRequestId) },
        };
      }
      case 'c2b_register_urls': {
        if (!has(shortcode)) throw new OperationRefused('NO_SHORTCODE', 'Choose the paybill or till to register.');
        const secret = await this.contexts.callbackSecret(ctx.provider.id);
        return {
          path: `/mpesa/c2b/${settings.c2b.apiVersion}/registerurl`,
          body: {
            ShortCode: shortcode,
            ResponseType: readText(input.responseType, settings.c2b.responseType),
            ConfirmationURL: callbackUrl(ctx, secret, 'c2b-confirm'),
            ValidationURL: callbackUrl(ctx, secret, 'c2b-validate'),
          },
        };
      }
      case 'c2b_simulate':
        return {
          path: `/mpesa/c2b/${settings.c2b.apiVersion}/simulate`,
          body: { ShortCode: Number(shortcode), CommandID: readText(input.commandId, 'CustomerPayBillOnline'), Amount: Number(input.amount), Msisdn: Number(toMsisdn(readText(input.phone, '254708374149'))), BillRefNumber: input.billRef ?? null },
        };
      case 'transaction_status': {
        const init = this.initiator(ctx);
        const secret = await this.contexts.callbackSecret(ctx.provider.id);
        if (!has(readText(input.transactionId)) && !has(readText(input.originalConversationId))) throw new OperationRefused('NO_TRANSACTION', 'Give the M-Pesa code (or the original conversation id) to check.');
        return {
          path: '/mpesa/transactionstatus/v1/query',
          body: {
            Initiator: init.name,
            SecurityCredential: init.credential,
            CommandID: 'TransactionStatusQuery',
            ...(has(readText(input.transactionId)) ? { TransactionID: readText(input.transactionId) } : {}),
            ...(has(readText(input.originalConversationId)) ? { OriginalConversationID: readText(input.originalConversationId) } : {}),
            PartyA: shortcode,
            IdentifierType: '4',
            ResultURL: callbackUrl(ctx, secret, 'result'),
            QueueTimeOutURL: callbackUrl(ctx, secret, 'timeout'),
            Remarks: readText(input.remarks, 'Status check').slice(0, 100),
            Occasion: readText(input.occasion, 'check').slice(0, 100),
          },
        };
      }
      case 'pull_register': {
        const secret = await this.contexts.callbackSecret(ctx.provider.id);
        const nominated = readText(input.nominatedNumber, settings.pull.nominatedNumber, '').trim();
        if (!has(shortcode) || !has(nominated)) throw new OperationRefused('PULL_INPUT', 'Registering for Pull Transactions needs the shortcode and the nominated phone number on the M-Pesa portal.');
        return { path: '/pulltransactions/v1/register', body: { ShortCode: shortcode, RequestType: 'Pull', NominatedNumber: nominated, CallBackURL: callbackUrl(ctx, secret, 'pull') } };
      }
      case 'pull_query':
        return { path: '/pulltransactions/v1/query', body: { ShortCode: shortcode, StartDate: String(input.startDate), EndDate: String(input.endDate), OffSetValue: readText(input.offset, 0) } };
      case 'qr_generate':
        return {
          path: '/mpesa/qrcode/v1/generate',
          body: { MerchantName: String(input.merchantName).slice(0, 26), RefNo: String(input.refNo).slice(0, 12), Amount: Number(input.amount), TrxCode: readText(input.trxCode, 'BG'), CPI: readText(input.cpi, shortcode), Size: readText(input.size, '300') },
        };
      case 'account_balance': {
        const init = this.initiator(ctx);
        const secret = await this.contexts.callbackSecret(ctx.provider.id);
        return { path: '/mpesa/accountbalance/v1/query', body: { Initiator: init.name, SecurityCredential: init.credential, CommandID: 'AccountBalance', PartyA: shortcode, IdentifierType: '4', Remarks: 'Balance check', QueueTimeOutURL: callbackUrl(ctx, secret, 'timeout'), ResultURL: callbackUrl(ctx, secret, 'result') } };
      }
      case 'reversal': {
        const init = this.initiator(ctx);
        const secret = await this.contexts.callbackSecret(ctx.provider.id);
        return { path: '/mpesa/reversal/v1/request', body: { Initiator: init.name, SecurityCredential: init.credential, CommandID: 'TransactionReversal', TransactionID: String(input.transactionId), Amount: String(input.amount), ReceiverParty: shortcode, RecieverIdentifierType: '11', ResultURL: callbackUrl(ctx, secret, 'result'), QueueTimeOutURL: callbackUrl(ctx, secret, 'timeout'), Remarks: readText(input.remarks, 'Reversal').slice(0, 100), Occasion: readText(input.occasion, 'reversal').slice(0, 100) } };
      }
      case 'b2c': {
        const init = this.initiator(ctx);
        const secret = await this.contexts.callbackSecret(ctx.provider.id);
        const phone = toMsisdn(readText(input.phone, ''));
        if (!has(phone)) throw new OperationRefused('PHONE_INVALID', 'The phone number is not a Kenyan mobile number.');
        return {
          path: '/mpesa/b2c/v3/paymentrequest',
          body: { OriginatorConversationID: op.originatorId, InitiatorName: init.name, SecurityCredential: init.credential, CommandID: readText(input.commandId, 'BusinessPayment'), Amount: String(input.amount), PartyA: shortcode, PartyB: phone, Remarks: readText(input.remarks, 'Payment').slice(0, 100), QueueTimeOutURL: callbackUrl(ctx, secret, 'timeout'), ResultURL: callbackUrl(ctx, secret, 'result'), Occassion: readText(input.occasion, '').slice(0, 100) },
        };
      }
      case 'b2pochi': {
        const init = this.initiator(ctx);
        const secret = await this.contexts.callbackSecret(ctx.provider.id);
        const phone = toMsisdn(readText(input.phone, ''));
        if (!has(phone)) throw new OperationRefused('PHONE_INVALID', 'The phone number is not a Kenyan mobile number.');
        return {
          path: '/mpesa/b2pochi/v1/paymentrequest',
          body: { OriginatorConversationID: op.originatorId, InitiatorName: init.name, SecurityCredential: init.credential, CommandID: 'BusinessPayToPochi', Amount: String(input.amount), PartyA: shortcode, PartyB: phone, Remarks: readText(input.remarks, 'Payment').slice(0, 100), QueueTimeOutURL: callbackUrl(ctx, secret, 'timeout'), ResultURL: callbackUrl(ctx, secret, 'result'), Occassion: readText(input.occasion, '').slice(0, 100) },
        };
      }
      case 'ratiba_create': {
        const secret = await this.contexts.callbackSecret(ctx.provider.id);
        if (!has(shortcode)) throw new OperationRefused('NO_SHORTCODE', 'Choose the paybill or till the standing order pays.');
        const phone = toMsisdn(readText(input.phone, ''));
        if (!has(phone)) throw new OperationRefused('PHONE_INVALID', 'The phone number is not a Kenyan mobile number.');
        const start = readText(input.startDate, '');
        const end = readText(input.endDate, '');
        const today = now.toISOString().slice(0, 10);
        if (start < today) throw new OperationRefused('DATES_INVALID', 'The first payment cannot be before today.');
        if (end < start) throw new OperationRefused('DATES_INVALID', 'The standing order cannot end before it starts.');
        const till = readText(input.receiverType, '4') === '2';
        return {
          path: '/standingorder/v1/createStandingOrderExternal',
          body: {
            StandingOrderName: readText(input.standingOrderName, '').slice(0, 40),
            StartDate: start.replaceAll('-', ''),
            EndDate: end.replaceAll('-', ''),
            BusinessShortCode: shortcode,
            TransactionType: till ? 'Standing Order Customer Pay Marchant' : 'Standing Order Customer Pay Bill',
            ReceiverPartyIdentifierType: till ? '2' : '4',
            Amount: String(input.amount),
            PartyA: phone,
            CallBackURL: callbackUrl(ctx, secret, 'ratiba'),
            AccountReference: readText(input.accountReference, '').slice(0, 12),
            TransactionDesc: readText(input.transactionDesc, 'Standing order').slice(0, 13),
            Frequency: readText(input.frequency, '4'),
          },
        };
      }
      case 'b2c_topup':
      case 'b2b_paybill':
      case 'b2b_buygoods': {
        const init = this.initiator(ctx);
        const secret = await this.contexts.callbackSecret(ctx.provider.id);
        return {
          path: '/mpesa/b2b/v1/paymentrequest',
          body: {
            Initiator: init.name,
            SecurityCredential: init.credential,
            CommandID: b2bCommand(op.operation),
            SenderIdentifierType: '4',
            RecieverIdentifierType: '4',
            Amount: String(input.amount),
            PartyA: shortcode,
            PartyB: String(input.partyB),
            AccountReference: readText(input.accountReference, '').slice(0, 13),
            ...(has(readText(input.requester)) ? { Requester: toMsisdn(readText(input.requester)) ?? undefined } : {}),
            Remarks: readText(input.remarks, 'Payment').slice(0, 100),
            QueueTimeOutURL: callbackUrl(ctx, secret, 'timeout'),
            ResultURL: callbackUrl(ctx, secret, 'result'),
          },
        };
      }
      case 'tax_remittance': {
        const init = this.initiator(ctx);
        const secret = await this.contexts.callbackSecret(ctx.provider.id);
        return {
          path: '/mpesa/b2b/v1/remittax',
          body: { Initiator: init.name, SecurityCredential: init.credential, CommandID: 'PayTaxToKRA', SenderIdentifierType: '4', RecieverIdentifierType: '4', Amount: String(input.amount), PartyA: shortcode, PartyB: '572572', AccountReference: String(input.prn), Remarks: readText(input.remarks, 'Tax').slice(0, 100), QueueTimeOutURL: callbackUrl(ctx, secret, 'timeout'), ResultURL: callbackUrl(ctx, secret, 'result') },
        };
      }
      case 'b2b_express': {
        const secret = await this.contexts.callbackSecret(ctx.provider.id);
        if (!has(shortcode)) throw new OperationRefused('NO_SHORTCODE', 'Choose the paybill that is to be paid.');
        return { path: '/v1/ussdpush/get-msisdn', body: { primaryShortCode: String(input.primaryShortCode), receiverShortCode: shortcode, amount: String(input.amount), paymentRef: String(input.paymentRef).slice(0, 20), callbackUrl: callbackUrl(ctx, secret, 'express'), partnerName: String(input.partnerName).slice(0, 40), RequestRefID: op.originatorId } };
      }
      case 'bill_optin':
      case 'bill_update_optin': {
        const secret = await this.contexts.callbackSecret(ctx.provider.id);
        return { path: op.operation === 'bill_optin' ? '/v1/billmanager-invoice/optin' : '/v1/billmanager-invoice/change-optin-details', body: { shortcode, email: String(input.email), officialContact: String(input.officialContact), sendReminders: readText(input.sendReminders, '1'), callbackurl: callbackUrl(ctx, secret, 'bill') } };
      }
      case 'bill_invoice':
        return { path: '/v1/billmanager-invoice/single-invoicing', body: billInvoice(input) };
      case 'bill_invoice_bulk':
        return { path: '/v1/billmanager-invoice/bulk-invoicing', body: Array.isArray(input.invoices) ? input.invoices.map((i) => billInvoice(i as Record<string, unknown>)) : [] };
      case 'bill_cancel':
        return { path: '/v1/billmanager-invoice/cancel-single-invoice', body: { externalReference: String(input.externalReference) } };
      case 'bill_cancel_bulk':
        return { path: '/v1/billmanager-invoice/cancel-bulk-invoices', body: toList(input.references).map((externalReference) => ({ externalReference: readText(externalReference) })) };
      case 'bill_acknowledge':
        return { path: '/v1/billmanager-invoice/reconciliation', body: { paymentDate: String(input.paymentDate), paidAmount: String(input.paidAmount), accountReference: String(input.accountReference), transactionId: String(input.transactionId), phoneNumber: readText(input.phoneNumber, ''), fullName: readText(input.fullName, ''), invoiceName: readText(input.invoiceName, ''), externalReference: readText(input.externalReference, '') } };
      default:
        throw new OperationRefused('UNKNOWN_OPERATION', `${op.operation} cannot be built.`);
    }
  }

  /** An asynchronous answer arrived (already authenticated). Finishes the operation if it matches one of ours. */
  async completeFromResult(providerId: string, payload: unknown): Promise<{ matched: boolean; op?: ProviderOperationRow; reason?: string }> {
    const result = parseAsyncResult(payload);
    if (!result) return { matched: false, reason: 'The body is not a Daraja result.' };
    const byOriginator = has(result.originatorId) ? await this.ops.byOriginator(providerId, result.originatorId) : null;
    const byConversation = !byOriginator && has(result.conversationId) ? await this.ops.byConversation(providerId, result.conversationId) : null;
    const op = byOriginator ?? byConversation;
    if (!op) return { matched: false, reason: 'No operation of ours has this originator or conversation id.' };
    if (['succeeded', 'failed', 'cancelled', 'rejected'].includes(op.status)) return { matched: true, op, reason: 'Already finished.' };
    // The conversation id sent back must be the one the platform gave us when it accepted the request.
    if (has(op.conversationId) && has(result.conversationId) && op.conversationId !== result.conversationId) {
      return { matched: false, reason: 'The conversation id does not match the one the platform gave for this request.' };
    }
    const ok = result.resultCode === '0';
    const params = result.params;
    const moneyOut = operationInfo(op.operation)?.moneyOut === true;
    // An answer is only trusted as "money moved" when it names the transaction. Without that it is held for a person.
    if (ok && moneyOut && !looksLikeReceipt(receiptFromParams(params) ?? result.transactionId ?? '')) {
      await this.ops.update(op.id, { status: 'in_doubt', conversationId: op.conversationId ?? result.conversationId, result: { resultCode: result.resultCode, resultDesc: result.resultDesc, params }, failureCode: 'NO_RECEIPT', failureReason: 'Safaricom said the payout succeeded but gave no transaction number. Check it on the M-Pesa statement before doing anything else.', nextAttemptAt: null });
      return { matched: true, op: (await this.ops.get(op.id)), reason: 'Held: no transaction number.' };
    }
    // A payout's "success" is only the callback's word until Safaricom's own record of the transaction agrees (settled by the engine).
    const awaitingCheck = ok && moneyOut;
    await this.ops.update(op.id, {
      status: finalStatus(awaitingCheck, ok),
      ...(awaitingCheck ? { nextAttemptAt: new Date(Date.now() + 15 * 60_000) } : {}),
      conversationId: op.conversationId ?? result.conversationId,
      platformReference: receiptFromParams(params) ?? result.transactionId,
      result: { resultCode: result.resultCode, resultDesc: result.resultDesc, params, references: result.references, transactionId: result.transactionId },
      failureCode: ok ? null : orElse(result.resultCode, 'RESULT_FAILED'),
      failureReason: ok ? null : (result.resultDesc ?? 'The platform reported a failure.'),
    });
    return { matched: true, op: (await this.ops.get(op.id)) };
  }

  /**
   * Ratiba's word on a standing order (its callback is not a "Result"). It is matched to our request by the id Safaricom gave when it
   * took the request in. Creating a standing order moves no money, so the answer settles the operation; each later payment arrives as
   * an ordinary payment to the paybill and is verified like any other.
   */
  async completeFromRatiba(providerId: string, payload: unknown): Promise<{ matched: boolean; op?: ProviderOperationRow; reason?: string }> {
    const answer = parseRatiba(payload);
    if (answer === null) return { matched: false, reason: 'The body is not a Ratiba answer.' };
    const byId = has(answer.responseRefId) ? await this.ops.byConversation(providerId, answer.responseRefId) : null;
    const op = byId?.operation === 'ratiba_create' ? byId : null;
    if (op === null) return { matched: false, reason: 'No standing order of ours has this reference.' };
    if (['succeeded', 'failed', 'cancelled', 'rejected'].includes(op.status)) return { matched: true, op, reason: 'Already finished.' };
    if (answer.succeeded === null) {
      await this.ops.update(op.id, { status: 'in_doubt', failureCode: 'UNCLEAR', failureReason: 'Safaricom did not say clearly whether the standing order was created. Check with the customer and on the M-Pesa portal.', nextAttemptAt: null });
      return { matched: true, op: await this.ops.get(op.id) };
    }
    await this.ops.update(op.id, {
      status: answer.succeeded ? 'succeeded' : 'failed',
      platformReference: answer.transactionId,
      result: { code: answer.code, description: answer.description, transactionId: answer.transactionId },
      failureCode: answer.succeeded ? null : orElse(answer.code, 'RATIBA_FAILED'),
      failureReason: answer.succeeded ? null : orElse(answer.description, 'The customer did not approve the standing order, or Safaricom could not create it.'),
    });
    return { matched: true, op: await this.ops.get(op.id) };
  }

  /** The platform said it timed the request out in its queue. The operation is not dead: it must be checked, never assumed. */
  async markTimedOut(providerId: string, payload: unknown): Promise<{ matched: boolean; op?: ProviderOperationRow }> {
    const body = (payload ?? {}) as Record<string, unknown>;
    const result = parseAsyncResult(body);
    const originator = result?.originatorId ?? (typeof body.OriginatorConversationID === 'string' ? body.OriginatorConversationID : null);
    const op = has(originator) ? await this.ops.byOriginator(providerId, originator) : null;
    if (!op) return { matched: false };
    if (['succeeded', 'failed', 'cancelled', 'rejected'].includes(op.status)) return { matched: true, op };
    await this.ops.update(op.id, { status: 'timed_out', failureCode: 'QUEUE_TIMEOUT', failureReason: 'The platform timed this request out before processing it. It has to be checked, not assumed.', nextAttemptAt: new Date(Date.now() + 120 * 1000) });
    return { matched: true, op: (await this.ops.get(op.id)) };
  }

  paramsOf(result: Record<string, unknown>): Record<string, string> {
    return resultParameters({ ResultParameters: (result as { ResultParameters?: unknown }).ResultParameters });
  }
}

/** The command a business-to-business style request is sent with. */
function b2bCommand(operation: string): string {
  if (operation === 'b2c_topup') return 'BusinessPayToBulk';
  return operation === 'b2b_paybill' ? 'BusinessPayBill' : 'BusinessBuyGoods';
}

/** One invoice in the form Bill Manager takes: phone in 254 form, due date with a time, and at least one line item. */
function billInvoice(input: Record<string, unknown>) {
  return {
    externalReference: String(input.externalReference),
    billedFullName: String(input.billedFullName),
    billedPhoneNumber: toMsisdn(String(input.billedPhoneNumber)) ?? String(input.billedPhoneNumber),
    billedPeriod: String(input.billedPeriod),
    invoiceName: String(input.invoiceName),
    dueDate: /\d{2}:\d{2}/.test(String(input.dueDate)) ? String(input.dueDate) : `${String(input.dueDate)} 00:00:00.00`,
    accountReference: String(input.accountReference),
    amount: String(input.amount),
    invoiceItems: Array.isArray(input.invoiceItems) ? input.invoiceItems : [{ itemName: String(input.invoiceName), amount: String(input.amount) }],
  };
}
