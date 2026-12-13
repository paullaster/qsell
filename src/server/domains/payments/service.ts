import type { DrizzleDb } from '@/server/db/drizzle/client';
import { OrderStages, type OrderFields } from '@/server/domains/orders/stages';
import type { StageSource } from '@/lib/order-stages';
import type { PaymentChannel } from '@/lib/payment-channels';
import { companySettings, orders, paymentAttempts, paymentProviderConfigs, providerTransactions, type BranchRow } from '@/server/db/drizzle/schema';
import { and, eq, ne, sql } from 'drizzle-orm';
import { newSecret } from './engine/redact';
import type { PaymentEngine } from './engine/payment-engine';
import type { AttemptSettler } from './engine/verification-service';
import type { InitiatePaymentResult } from './port';
import { type PaymentRegistry } from './registry';
import { PaymentAttemptRepository, PaymentConfigRepository } from './repository';
import { decryptCredentials, encryptCredentials, needsResealing } from './crypto';
import { PAYMENT_PROVIDER_META, type PaymentProviderCode } from './types';
import { OrderRepository } from '@/server/domains/orders/repository';
import { getContainer } from '@/server/di/container';
import { InventoryReservationService } from '@/server/domains/inventory/reservation-service';

import { has, readText } from '@/lib/values';

export class PaymentService implements AttemptSettler {
  private readonly orderRepo: OrderRepository;
  private engine: PaymentEngine | null = null;

  constructor(
    private readonly db: DrizzleDb,
    private readonly registry: PaymentRegistry,
    private readonly configs = new PaymentConfigRepository(db),
    private readonly attempts = new PaymentAttemptRepository(db),
  ) {
    this.orderRepo = new OrderRepository(db);
  }

  /** The engine is built after the service (it needs it to settle payments), so it is attached afterwards. */
  useEngine(engine: PaymentEngine) {
    this.engine = engine;
  }

  async resolvePublicBaseUrl(branch: BranchRow): Promise<string> {
    if (has(branch.publicBaseUrl?.trim())) return branch.publicBaseUrl.replace(/\/$/, '');
    const companies = await this.db
      .select()
      .from(companySettings)
      .where(eq(companySettings.id, branch.companyId))
      .limit(1);
    const companyUrl = companies[0]?.publicBaseUrl?.trim();
    if (has(companyUrl)) return companyUrl.replace(/\/$/, '');
    throw new Error(
      'Public base URL is not configured. Set it on the company or branch in Settings so payment callbacks can be built.',
    );
  }

  buildCallbackUrl(
    publicBaseUrl: string,
    providerCode: PaymentProviderCode,
    token: string,
  ): string {
    const prefix = PAYMENT_PROVIDER_META[providerCode].callbackPathPrefix;
    return `${publicBaseUrl.replace(/\/$/, '')}${prefix}/${token}`;
  }

  /**
   * Signs in to the provider with the credentials saved for this branch account, without moving
   * money, and remembers the result. Never returns or logs a credential.
   */
  async testConnection(configId: string): Promise<{ ok: boolean; message: string; at: Date }> {
    const config = await this.configs.getById(configId);
    if (!config) throw new Error('That provider account does not exist.');
    const code = config.providerCode as PaymentProviderCode;
    let result: { ok: boolean; message: string };
    try {
      const credentials = decryptCredentials(config.credentialsEncrypted);
      if (!credentials) {
        result = { ok: false, message: 'No credentials are saved for this provider yet.' };
      } else {
        result = await this.registry
          .resolve(code)
          .testConnection(credentials, config.settings, config.apiBaseUrl);
      }
    } catch (error) {
      result = { ok: false, message: error instanceof Error ? error.message.slice(0, 300) : 'The test could not run.' };
    }
    await this.configs.recordTest(config.id, result.ok, result.message);
    return { ...result, at: new Date() };
  }

  /**
   * Seals credentials that were sealed under an older key (or before keys had ids) again under the
   * current one, so a retired key can eventually be dropped. A row that cannot be opened is
   * reported, never overwritten.
   */
  async resealCredentials(): Promise<{ resealed: number; failed: { id: string; reason: string }[] }> {
    const rows = await this.db.select().from(paymentProviderConfigs);
    let resealed = 0;
    const failed: { id: string; reason: string }[] = [];
    for (const row of rows) {
      if (!needsResealing(row.credentialsEncrypted)) continue;
      try {
        const plain = decryptCredentials(row.credentialsEncrypted);
        if (!plain) continue;
        await this.db
          .update(paymentProviderConfigs)
          .set({ credentialsEncrypted: encryptCredentials(plain), updatedAt: new Date() })
          .where(eq(paymentProviderConfigs.id, row.id));
        resealed += 1;
      } catch (error) {
        failed.push({ id: row.id, reason: error instanceof Error ? error.message.slice(0, 160) : 'unknown' });
      }
    }
    return { resealed, failed };
  }

  capabilitiesOf(code: PaymentProviderCode): readonly string[] {
    return this.registry.resolve(code).capabilities;
  }

  /**
   * The provider (and the payment method) a checkout for this branch and service goes through: a
   * method of the branch, or of every branch, whose provider is switched on. A branch that has no
   * method for the service yet still gets the provider that was configured for it the older way.
   */
  async resolveCheckout(branch: BranchRow, providerCode: PaymentProviderCode, channel: PaymentChannel = 'web_shop') {
    const candidates = await this.configs.checkoutCandidates(branch.companyId, branch.id, channel);
    const hit = candidates.find((c) => c.providerCode === providerCode);
    if (hit) {
      const provider = await this.configs.getById(hit.providerId);
      if (provider) return { provider, methodId: hit.methodId as string | null };
    }
    const legacy = await this.configs.getByBranchAndProvider(branch.id, providerCode);
    return legacy?.isEnabled === true ? { provider: legacy, methodId: null as string | null } : null;
  }

  /** One provider per service that this branch can offer at checkout. */
  async listEnabledProviders(branch: BranchRow) {
    const out = new Map<string, Awaited<ReturnType<PaymentConfigRepository['getById']>> & object>();
    for (const c of await this.configs.checkoutCandidates(branch.companyId, branch.id)) {
      if (out.has(c.providerCode)) continue;
      const provider = await this.configs.getById(c.providerId);
      if (provider) out.set(c.providerCode, provider);
    }
    for (const row of await this.configs.listByBranch(branch.id)) {
      if (row.isEnabled && !out.has(row.providerCode)) out.set(row.providerCode, row);
    }
    return [...out.values()];
  }

  async initiatePayment(params: {
    branch: BranchRow;
    providerCode: PaymentProviderCode;
    orderId: string;
    orderNumber: string;
    amount: number;
    currency: string;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    /** The number to write on the order as the one this payment is made from. Left out when the payment does not use a phone. */
    recordPhone?: string | null;
    /** Where the payment was started from, for the order's timeline. */
    stageSource?: StageSource;
    description?: string;
    /** Where the payment is taken, which decides the methods and the provider set-up it goes through. The web shop when left out. */
    channel?: PaymentChannel;
  }) {
    const resolved = await this.resolveCheckout(params.branch, params.providerCode, params.channel);
    if (resolved?.provider.isEnabled !== true) {
      throw new Error(`Payment provider ${params.providerCode} is not enabled for this branch`);
    }
    const config = resolved.provider;
    const credentials = decryptCredentials(config.credentialsEncrypted);
    if (!credentials) {
      throw new Error(
        `No credentials saved for ${PAYMENT_PROVIDER_META[params.providerCode].label}. Configure them in admin.`,
      );
    }

    const publicBaseUrl = await this.resolvePublicBaseUrl(params.branch);
    // An unguessable secret, not a time-ordered id: whoever knows the address can announce a payment for it.
    const callbackToken = newSecret();
    const callbackUrl = this.buildCallbackUrl(publicBaseUrl, params.providerCode, callbackToken);

    const attempt = await this.attempts.create({
      branchId: params.branch.id,
      providerConfigId: config.id,
      providerCode: params.providerCode,
      orderId: params.orderId,
      orderNumber: params.orderNumber,
      amount: params.amount.toFixed(2),
      currency: params.currency,
      callbackToken,
      callbackUrl,
      customerPhone: params.customerPhone,
      customerEmail: params.customerEmail,
      requestPayload: {
        amount: params.amount,
        currency: params.currency,
        orderId: params.orderId,
      },
    });

    const adapter = this.registry.resolve(params.providerCode);
    let result: InitiatePaymentResult;
    if (params.providerCode === 'mpesa_daraja' && this.engine) {
      // Written down before it is sent, logged when it is, and checked with Safaricom afterwards.
      result = await this.startDarajaStk(config.id, resolved.methodId, attempt.id, callbackUrl, params);
    } else {
      result = await adapter.initiate(
        {
          attemptId: attempt.id,
          orderId: params.orderId,
          orderNumber: params.orderNumber,
          amount: params.amount,
          currency: params.currency,
          customerName: params.customerName,
          customerEmail: params.customerEmail,
          customerPhone: params.customerPhone,
          callbackUrl,
          description: params.description,
        },
        credentials,
        config.settings,
        config.apiBaseUrl,
      );
    }

    const status = result.status === 'failed' || result.status === 'awaiting_redirect' ? result.status : 'pending';

    const updated = await this.attempts.update(attempt.id, {
      status,
      providerReference: result.providerReference ?? null,
      externalReference: result.externalReference ?? null,
      redirectUrl: result.redirectUrl ?? null,
      responsePayload: result.rawResponse ?? {},
      errorMessage: result.errorMessage ?? null,
    });

    if (status !== 'failed' && this.engine) {
      // Whether or not a callback arrives, the payment is checked with the platform.
      const { engineSettings } = await import('./engine/settings');
      await this.engine.jobs.verifyAttempt(attempt.id, engineSettings(config.settings).verification.pollSeconds[0] ?? 15).catch((e: unknown) => console.error('[payments] could not schedule the check', e));
    }

    // The order's stage moves through the stage writer: a payment started, or one that could not be started, each with its time.
    const [counted] = await this.db.select({ n: sql<number>`count(*)::int` }).from(paymentAttempts).where(eq(paymentAttempts.orderId, params.orderId));
    const attemptNo = counted?.n ?? 1;
    await OrderStages.move(this.db, params.orderId, status === 'failed' ? 'payment_failed' : 'payment_started', status === 'failed' ? 'failed' : 'entered', {
      ref: { type: 'payment_attempt', id: attempt.id },
      attemptNo,
      ...(params.stageSource === undefined ? {} : { source: params.stageSource }),
      ...(status === 'failed' ? { reasonCode: 'payment_start_failed', message: result.errorMessage ?? 'The payment could not be started.' } : {}),
      detail: { provider: params.providerCode, amount: params.amount, currency: params.currency },
      fields: {
        paymentMethod: params.providerCode,
        ...(has(params.recordPhone) ? { paymentPhone: params.recordPhone } : {}),
        // The finance method it goes through decides which bank account and G/L account it posts to.
        ...(has(resolved.methodId) ? { paymentMethodId: resolved.methodId } : {}),
      },
    });

    if (status === 'failed') {
      await InventoryReservationService.releaseOrder(
        params.orderId,
        'payment_initiation_failed',
        `payment:${params.providerCode}`,
      );
    }

    return { attempt: updated, result };
  }

  private async startDarajaStk(
    providerId: string,
    methodId: string | null,
    attemptId: string,
    callbackUrl: string,
    params: { orderNumber: string; amount: number; customerPhone: string; description?: string },
  ): Promise<InitiatePaymentResult> {
    if (!this.engine) return { status: 'failed', errorMessage: 'M-Pesa Express is not available right now.' };
    const { op } = await this.engine.daraja.start({
      providerId,
      methodId,
      operation: 'stk_push',
      input: { amount: params.amount, phone: params.customerPhone, callbackUrl, accountReference: params.orderNumber, description: params.description ?? `Order ${params.orderNumber}` },
      idempotencyKey: `stk:${attemptId}`,
      subject: { type: 'payment_attempt', id: attemptId },
      origin: { surface: 'storefront', action: 'checkout' },
    }).catch((error: unknown) => ({ op: null, error }));
    if (op?.status !== 'accepted') {
      return { status: 'failed', errorMessage: op?.failureReason ?? 'M-Pesa Express could not be started.', rawResponse: (op?.response ?? {}) };
    }
    const r = op.response;
    return {
      status: 'pending',
      providerReference: readText(r.CheckoutRequestID, op.conversationId, ''),
      externalReference: readText(r.MerchantRequestID, ''),
      customerMessage: readText(r.CustomerMessage, 'STK push sent'),
      rawResponse: r,
    };
  }

  /** Has a verified transaction already been counted for this attempt? */
  /** A sale rung up at the till: its payment is counted by the till itself, not by the web-shop steps in `succeed` and `fail`. */
  private async isCounterSale(orderId: string): Promise<boolean> {
    const [row] = await this.db.select({ module: orders.salesModule }).from(orders).where(eq(orders.id, orderId)).limit(1);
    return row?.module === 'pos_cash_sale';
  }

  async isSettled(attemptId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: providerTransactions.id })
      .from(providerTransactions)
      .where(and(eq(providerTransactions.consumedType, 'payment_attempt'), eq(providerTransactions.consumedId, attemptId)))
      .limit(1);
    return Boolean(row);
  }

  /**
   * The platform itself confirmed this payment (and it agrees with what we asked for): only now does the
   * order become paid. Safe to run again: every step it takes is idempotent.
   */
  async succeed(attemptId: string, input: { reference: string | null; verifiedBy: string; transactionId: string }): Promise<{ settled: boolean }> {
    const [attempt] = await this.db.select().from(paymentAttempts).where(eq(paymentAttempts.id, attemptId));
    if (!attempt) return { settled: false };
    await this.db
      .update(paymentAttempts)
      .set({ status: 'successful', paidAt: attempt.paidAt ?? new Date(), errorMessage: null, updatedAt: new Date() })
      .where(and(eq(paymentAttempts.id, attemptId), ne(paymentAttempts.status, 'cancelled')));
    // A checkout id is not a receipt. The platform confirmed the payment, so the order is paid; the ledger credit
    // needs the platform's own transaction number and waits for it (the reconcile screen lists it) if none came.
    // A till sale is finished by the till: the payment is recorded as one of its tenders, with the stock, the receipt and the books.
    if (await this.isCounterSale(attempt.orderId)) {
      void getContainer().counterPrompts.paid(attemptId, has(input.reference) && !input.reference.startsWith('ws_CO_') ? input.reference : null).catch((error: unknown) => console.error('[payments] the till sale was not finished', attemptId, error));
      return { settled: true };
    }
    const real = has(input.reference) && !input.reference.startsWith('ws_CO_') ? input.reference : null;
    const receiptProviders = attempt.providerCode === 'mpesa_daraja' || attempt.providerCode === 'kcb_buni';
    // Without a receipt the order is still paid and moves on; the reference is added by a person (or the
    // next check) and must never wipe one that is already there.
    const fields: OrderFields = {};
    if (has(real)) {
      fields.transactionReference = real;
      if (receiptProviders) fields.mpesaReceiptNumber = real;
    }
    // Once per payment attempt: running this again saves a receipt that came late but never moves the order back a stage.
    await OrderStages.move(this.db, attempt.orderId, 'payment_confirmed', 'succeeded', {
      ref: { type: 'payment_attempt', id: attemptId },
      fields,
      detail: { provider: attempt.providerCode, verifiedBy: input.verifiedBy, amount: Number(attempt.amount), currency: attempt.currency },
      ...(attempt.paidAt === null ? {} : { providerTime: attempt.paidAt }),
    });
    // A payment that comes after its hold was given back (a failure was reported, then the customer paid again) must hold the stock
    // again before it is issued; if it cannot, the order is paid but nothing leaves the shelf, which a person must see.
    const held = await InventoryReservationService.reholdOrder(attempt.orderId).catch((error: unknown) => {
      console.error('[payments] could not check the stock hold', attempt.orderId, error);
      return { ok: false as const, error: 'The stock hold could not be checked.' };
    });
    if (held.ok) {
      await InventoryReservationService.fulfilOrder(attempt.orderId);
    } else {
      await OrderStages.move(this.db, attempt.orderId, 'payment_discrepancy', 'failed', {
        ref: { type: 'payment_attempt', id: attemptId },
        reasonCode: 'paid_after_release',
        message: 'The payment arrived after the stock held for this order was given back, and the stock could not be held again. Check the stock before sending it.',
        detail: { provider: attempt.providerCode, reason: held.error },
      });
    }
    // The shopper is told the payment was received (for the shop's own orders; the job is idempotent and retried by the worker).
    void import('@/server/queue/worker').then(({ enqueueOrderEmail }) => enqueueOrderEmail(attempt.orderId, 'paid')).catch((error: unknown) => console.error('[payments] could not queue the payment mail', attempt.orderId, error));
    // The tax invoice is issued as the sale is paid, not when someone first asks for the PDF. Numbering is once per order and the
    // KRA signing follows the company's rules; neither may hold up the payment.
    void getContainer().invoices.generatePdf(attempt.orderId, 'tax_invoice').catch((error: unknown) => console.error('[payments] tax invoice not issued at payment', attempt.orderId, error));
    // The ledger credit needs the reference; without one it waits instead of failing the payment.
    if (has(real)) {
      await getContainer().customers.applyOrderPayment(attempt.orderId);
      await getContainer().transactionReconcile.reconcileSuccessfulPaymentAttempt(attemptId);
    }
    return { settled: true };
  }

  /**
   * A paid order whose payment came without a receipt gets it now. Only the reference changes: the order's
   * stage is left alone, so an order already dispatched is not pulled back to processing.
   */
  async attachReference(attemptId: string, reference: string): Promise<void> {
    const [attempt] = await this.db.select().from(paymentAttempts).where(eq(paymentAttempts.id, attemptId));
    if (!attempt) return;
    const receiptProviders = attempt.providerCode === 'mpesa_daraja' || attempt.providerCode === 'kcb_buni';
    await this.orderRepo.update(attempt.orderId, {
      transactionReference: reference,
      ...(receiptProviders ? { mpesaReceiptNumber: reference } : {}),
    });
    await getContainer().customers.applyOrderPayment(attempt.orderId);
    await getContainer().transactionReconcile.reconcileSuccessfulPaymentAttempt(attemptId);
  }

  /** The platform itself says it did not go through. */
  /** A claimed code that was found but needs a person: the claim keeps the reason and stays open; the order is not touched. */
  async holdClaim(attemptId: string, input: { reason: string; code: string | null }): Promise<void> {
    const [attempt] = await this.db.select().from(paymentAttempts).where(eq(paymentAttempts.id, attemptId));
    if (!attempt || attempt.status === 'successful') return;
    await this.db.update(paymentAttempts).set({ errorMessage: input.reason.slice(0, 500), responsePayload: { claim: { code: input.code, reason: input.reason.slice(0, 500), held: true } }, updatedAt: new Date() }).where(eq(paymentAttempts.id, attemptId));
    await OrderStages.move(this.db, attempt.orderId, 'payment_pending_verification', 'failed', {
      ref: { type: 'payment_attempt', id: attemptId },
      reasonCode: input.code ?? 'claim_held',
      message: input.reason,
      detail: { provider: attempt.providerCode, kind: 'customer_claim', code: attempt.claimedReceipt, heldForPerson: true },
    });
  }

  async fail(attemptId: string, input: { reason: string; code: string | null }): Promise<{ settled: boolean }> {
    const [attempt] = await this.db.select().from(paymentAttempts).where(eq(paymentAttempts.id, attemptId));
    if (!attempt || attempt.status === 'successful') return { settled: false };
    await this.db.update(paymentAttempts).set({ status: 'failed', errorMessage: input.reason.slice(0, 500), ...(attempt.source === 'customer_claim' ? { responsePayload: { claim: { code: input.code, reason: input.reason.slice(0, 500) } } } : {}), updatedAt: new Date() }).where(eq(paymentAttempts.id, attemptId));
    // A code the shopper gave that was not a payment for this order says nothing about the order: it is on the timeline with its time and
    // reason, and the order and the stock held for it stay as they are, so the shopper can try another code or pay again.
    if (attempt.source === 'customer_claim') {
      await OrderStages.move(this.db, attempt.orderId, 'payment_pending_verification', 'failed', {
        ref: { type: 'payment_attempt', id: attemptId },
        reasonCode: input.code ?? 'claim_refused',
        message: input.reason,
        detail: { provider: attempt.providerCode, kind: 'customer_claim', code: attempt.claimedReceipt },
      });
      return { settled: true };
    }
    await OrderStages.move(this.db, attempt.orderId, 'payment_failed', 'failed', {
      ref: { type: 'payment_attempt', id: attemptId },
      reasonCode: input.code ?? 'payment_failed',
      message: input.reason,
      detail: { provider: attempt.providerCode },
    });
    // A prompt at the till that did not go through leaves the sale open for another try: the goods stay held for it.
    if (!(await this.isCounterSale(attempt.orderId))) await InventoryReservationService.releaseOrder(attempt.orderId, 'payment_callback_failed', `payment:${attempt.providerCode}`);
    return { settled: true };
  }
}
