import { eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { users, vendorContacts, vendors } from '@/server/db/drizzle/schema';
import type { CompanySettingsRepository } from '@/server/domains/company/repository';
import type { EmailAttachment, EmailPort } from '@/server/ports/communications';
import { resolvePublicBaseUrl } from '@/server/domains/auth/account-service';
import { composeEmail } from '@/server/domains/email-templates/compose';
import { sectionLabel } from '@/lib/vendor-profile';

type Details = readonly (readonly [string, string])[];

/**
 * The mail vendors and staff get about onboarding, bank changes and expiring documents (design doc §20). A message that cannot
 * be sent is written to the log and never stops the decision it is about: the decision is already saved and shown in the
 * vendor's history. Links are built from configuration only, never from a request.
 */
export class VendorNotifier {
  constructor(
    private readonly db: DrizzleDb,
    private readonly email: EmailPort,
    private readonly company: CompanySettingsRepository,
  ) {}

  /** Writes one mail from its template. The words are the company's (Settings, Email, Templates); this works out who gets it and the values. */
  private async send(to: string[], key: string, vars: Record<string, string>, path: string, details?: Details, attachments?: EmailAttachment[]): Promise<boolean> {
    const recipients = [...new Set(to.map((a) => a.trim().toLowerCase()).filter((a) => a !== ''))];
    if (recipients.length === 0) return false;
    try {
      const settings = await this.company.ensureSeeded();
      const base = resolvePublicBaseUrl(settings.publicBaseUrl);
      const store = settings.tradingName.trim() === '' ? 'our store' : settings.tradingName;
      const message = await composeEmail({ key, vars: { tradingName: store, ...vars }, actionUrl: `${base}${path}`, details });
      for (const to1 of recipients) {
        const result = await this.email.send({ to: to1, ...message, ...(attachments === undefined ? {} : { attachments }) });
        if (result.provider === 'console') return false;
      }
      return true;
    } catch (error) {
      console.error('[vendor.notify] mail not sent', { key, error });
      return false;
    }
  }

  /** The vendor's own address and the people it named as contacts; the owner is always among them. */
  private async vendorAddresses(vendorId: string, only?: 'finance' | 'all'): Promise<{ legalName: string; addresses: string[] }> {
    const [v] = await this.db.select({ legalName: vendors.legalName, email: vendors.email }).from(vendors).where(eq(vendors.id, vendorId));
    if (v === undefined) return { legalName: '', addresses: [] };
    const contacts = await this.db.select({ email: vendorContacts.email, role: vendorContacts.role, isPrimary: vendorContacts.isPrimary }).from(vendorContacts).where(eq(vendorContacts.vendorId, vendorId));
    const picked = contacts.filter((c) => only !== 'finance' || c.role === 'finance' || c.role === 'management' || c.isPrimary);
    return { legalName: v.legalName, addresses: [v.email, ...picked.map((c) => c.email)] };
  }

  private async staffAddress(): Promise<string[]> {
    const settings = await this.company.ensureSeeded();
    return [settings.email];
  }

  async applicationReceived(vendorId: string, version: number): Promise<void> {
    const { legalName } = await this.vendorAddresses(vendorId);
    await this.send(await this.staffAddress(), 'vendor_application_received', { legalName, version: String(version) }, '/admin/vendors/review');
  }

  async reviewRequested(vendorId: string, message: string): Promise<void> {
    const { legalName } = await this.vendorAddresses(vendorId);
    await this.send(await this.staffAddress(), 'vendor_review_requested', { legalName, message }, `/admin/vendors/${vendorId}?from=review`);
  }

  async reviewReopened(vendorId: string, note: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_review_reopened', { note }, '/vendor/profile');
  }

  async reviewUpheld(vendorId: string, note: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_review_upheld', { note }, '/vendor');
  }

  async revisionRequested(vendorId: string, notes: Partial<Record<string, string>>, comment: string | null): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    const details = Object.entries(notes).map(([k, v]) => [sectionLabel(k), v ?? ''] as const);
    await this.send(addresses, 'vendor_revision_requested', { comment: comment ?? '' }, '/vendor/profile', details);
  }

  async approved(vendorId: string, number: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_approved', {}, '/vendor', [['Vendor number', number]]);
  }

  async refused(vendorId: string, reason: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_refused', {}, '/vendor', [['Reason', reason]]);
  }

  async bankChangeProposed(vendorId: string, bankName: string, last4: string): Promise<void> {
    const { legalName, addresses } = await this.vendorAddresses(vendorId, 'finance');
    const details = [['Bank', bankName], ['Account ending', last4]] as const;
    await this.send(addresses, 'vendor_bank_change_proposed', {}, '/vendor/profile/financial', details);
    await this.send(await this.staffAddress(), 'vendor_bank_change_proposed_staff', { legalName }, '/admin/vendors/bank-changes', details);
  }

  async bankChangeDecided(vendorId: string, outcome: 'approved' | 'refused', note: string | null, effectiveFrom: Date | null): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId, 'finance');
    const details: [string, string][] = [];
    if (effectiveFrom !== null) details.push(['In use from', effectiveFrom.toISOString().slice(0, 10)]);
    if (note !== null) details.push(['Note', note]);
    await this.send(addresses, outcome === 'approved' ? 'vendor_bank_change_approved' : 'vendor_bank_change_refused', {}, '/vendor/profile/financial', details);
  }

  async documentExpiring(vendorId: string, typeName: string, expiresOn: string, daysLeft: number): Promise<void> {
    const { legalName, addresses } = await this.vendorAddresses(vendorId);
    const when = daysLeft <= 0 ? 'expires today' : `expires in ${String(daysLeft)} days`;
    const documentType = typeName.toLowerCase();
    await this.send(addresses, 'vendor_document_expiring', { documentType, when }, '/vendor/profile/attachments', [['Document', typeName], ['Expires on', expiresOn]]);
    if (daysLeft <= 7) {
      await this.send(await this.staffAddress(), 'vendor_document_expiring_staff', { legalName, documentType, when }, '/admin/vendors/expiring', [['Vendor', legalName], ['Expires on', expiresOn]]);
    }
  }

  async documentExpired(vendorId: string, typeName: string, expiresOn: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_document_expired', { documentType: typeName.toLowerCase() }, '/vendor/profile/attachments', [['Document', typeName], ['Expired on', expiresOn]]);
  }

  /** Mailed to someone invited to a vendor's portal; `path` carries the single-use link. */
  async invitation(to: string, name: string, businessName: string, path: string, role: string): Promise<void> {
    const sent = await this.send([to], 'vendor_invitation', { name, businessName }, path, [['Your role', role]]);
    if (!sent) throw new Error('Invitation email delivery did not complete.');
  }

  async suspended(vendorId: string, reason: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_suspended', {}, '/vendor', [['Reason', reason]]);
  }

  async prequalSubmitted(vendorId: string, categoryName: string): Promise<void> {
    const { legalName } = await this.vendorAddresses(vendorId);
    await this.send(await this.staffAddress(), 'vendor_prequal_submitted', { legalName, categoryName }, '/admin/vendors/prequalification');
  }

  async prequalDecided(vendorId: string, categoryName: string, outcome: 'approved' | 'rejected' | 'revision' | 'suspended' | 'revoked' | 'reinstated' | 'expired', note: string | null, until: string | null): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    const details: [string, string][] = [['Category', categoryName]];
    if (until !== null) details.push(['Qualified until', until]);
    if (note !== null) details.push(['Note', note]);
    await this.send(addresses, `vendor_prequal_${outcome}`, { categoryName }, '/vendor/prequalification', details);
  }

  /** Every vendor's own contacts, separately: one invitation each, never a shared list of who else was invited. */
  private async eachVendor(vendorIds: string[], make: (vendorId: string, addresses: string[]) => Promise<void>): Promise<void> {
    for (const id of vendorIds) {
      const { addresses } = await this.vendorAddresses(id);
      await make(id, addresses);
    }
  }

  async rfqInvited(vendorIds: string[], number: string, title: string, deadline: Date): Promise<void> {
    await this.eachVendor(vendorIds, async (_id, addresses) => {
      await this.send(addresses, 'vendor_rfq_invited', { number, title }, '/vendor/rfqs', [['Request', number], ['Quotes are due', utc(deadline)]]);
    });
  }

  async rfqAddendum(vendorIds: string[], number: string, title: string, text: string, deadline: Date | null): Promise<void> {
    const requestRef = number === '' ? title : `${number} · ${title}`;
    const details: [string, string][] = [['Request', requestRef]];
    if (deadline !== null) details.push(['New deadline', utc(deadline)]);
    await this.eachVendor(vendorIds, async (_id, addresses) => {
      await this.send(addresses, 'vendor_rfq_addendum', { requestRef: number === '' ? title : number, text }, '/vendor/rfqs', details);
    });
  }

  async rfqClosed(vendorIds: string[], number: string, title: string, reason: string): Promise<void> {
    await this.eachVendor(vendorIds, async (_id, addresses) => {
      await this.send(addresses, 'vendor_rfq_closed', { number, title, reason }, '/vendor/rfqs', [['Request', number]]);
    });
  }

  async rfqCancelled(vendorIds: string[], number: string, title: string, reason: string): Promise<void> {
    await this.eachVendor(vendorIds, async (_id, addresses) => {
      await this.send(addresses, 'vendor_rfq_cancelled', { number, title, reason }, '/vendor/rfqs', [['Request', number]]);
    });
  }

  async rfqReminder(vendorId: string, number: string, title: string, deadline: Date, hours: number): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_rfq_reminder', { number, title, hours: String(hours) }, '/vendor/rfqs', [['Request', number], ['Quotes are due', utc(deadline)]]);
  }

  async quoteReceived(vendorId: string, number: string, version: number): Promise<void> {
    const { legalName } = await this.vendorAddresses(vendorId);
    await this.send(await this.staffAddress(), 'vendor_quote_received', { legalName, number, version: String(version) }, '/admin/vendors/rfqs', [['Request', number]]);
  }

  async quoteRevisionRequested(vendorId: string, number: string, title: string, comment: string, due: Date): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_quote_revision_requested', { number, title, comment }, '/vendor/rfqs', [['Request', number], ['Send the revision by', utc(due)]]);
  }

  async quoteRejected(vendorId: string, number: string, title: string, reason: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_quote_rejected', { number, title }, '/vendor/rfqs', [['Request', number], ['Reason', reason]]);
  }

  async rfqResult(vendorId: string, number: string, title: string, awarded: boolean): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, awarded ? 'vendor_rfq_awarded' : 'vendor_rfq_not_awarded', { number, title }, '/vendor/rfqs', [['Request', number]]);
  }

  async poSent(vendorId: string, number: string, total: string, currency: string, expected: string | null): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_po_sent', { number }, '/vendor/orders', [['Order', number], ['Total', `${total} ${currency}`], ['Expected delivery', expected ?? 'to be agreed']]);
  }

  async deliveryNotice(vendorId: string, number: string, order: string, deliveryNote: string, lines: string[]): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_delivery_notice', { number, order, deliveryNote }, '/vendor/orders', lines.slice(0, 8).map((t, i) => [`Difference ${String(i + 1)}`, t] as const));
  }

  async poAmended(vendorId: string, number: string, version: number, changes: string[], reason: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_po_amended', { number, version: String(version), reason }, '/vendor/orders', changes.slice(0, 8).map((c, i) => [`Change ${String(i + 1)}`, c] as const));
  }

  async poCancelled(vendorId: string, number: string, reason: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_po_cancelled', { number, reason }, '/vendor/orders', [['Order', number]]);
  }

  async poConfirmed(vendorId: string, number: string): Promise<void> {
    const { legalName } = await this.vendorAddresses(vendorId);
    await this.send(await this.staffAddress(), 'vendor_po_confirmed', { legalName, number }, '/admin/vendors/orders', [['Order', number]]);
  }

  async advanceApproved(vendorId: string, number: string, amount: string, currency: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId, 'finance');
    await this.send(addresses, 'vendor_advance_approved', { number }, '/vendor/orders', [['Order', number], ['Advance', `${amount} ${currency}`]]);
  }

  async returnPosted(vendorId: string, number: string, orderNumber: string, reason: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_return_posted', { number, orderNumber, reason }, '/vendor/orders', [['Return', number], ['Order', orderNumber]]);
  }

  async refundRecorded(vendorId: string, number: string, amount: string, currency: string, reference: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId, 'finance');
    await this.send(addresses, 'vendor_refund_recorded', { number }, '/vendor/payments', [['Refund', number], ['Amount', `${amount} ${currency}`], ['Your reference', reference]]);
  }

  async contractApproved(vendorId: string, number: string, title: string, validFrom: string, validTo: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_contract_approved', { number, title }, '/vendor/orders', [['Contract', number], ['From', validFrom], ['To', validTo]]);
  }

  async contractEnded(vendorId: string, number: string, reason: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId);
    await this.send(addresses, 'vendor_contract_ended', { number, reason }, '/vendor/orders', [['Contract', number]]);
  }

  /** Tells the person who wrote a requisition what was decided, at the address on their account. */
  async requisitionDecided(userId: string | null, number: string, title: string, outcome: 'approved' | 'refused' | 'sent_back' | 'converted', note: string | null): Promise<void> {
    if (userId === null || !/^[0-9a-f-]{36}$/i.test(userId)) return;
    const [u] = await this.db.select({ email: users.email }).from(users).where(eq(users.id, userId));
    if (u === undefined) return;
    await this.send([u.email], `vendor_requisition_${outcome}`, { number, title, note: note ?? '' }, '/admin/vendors/requisitions', [['Requisition', number]]);
  }

  async invoiceSubmitted(vendorId: string, number: string): Promise<void> {
    const { legalName } = await this.vendorAddresses(vendorId);
    await this.send(await this.staffAddress(), 'vendor_invoice_submitted', { legalName, number }, '/admin/vendors/invoices', [['Invoice', number]]);
  }

  async invoiceReturned(vendorId: string, number: string, reason: string, note: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId, 'finance');
    await this.send(addresses, 'vendor_invoice_returned', { number }, '/vendor/invoices', [['Invoice', number], ['Reason', reason], ['What to fix', note === '' ? 'See the invoice' : note]]);
  }

  async invoiceRefused(vendorId: string, number: string, reason: string, note: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId, 'finance');
    await this.send(addresses, 'vendor_invoice_refused', { number }, '/vendor/invoices', [['Invoice', number], ['Reason', reason], ['Note', note === '' ? '-' : note]]);
  }

  async invoiceBooked(vendorId: string, number: string, vendorNo: string, total: string, currency: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId, 'finance');
    await this.send(addresses, 'vendor_invoice_booked', { number, vendorNo }, '/vendor/invoices', [['Our number', number], ['Your number', vendorNo], ['Amount', `${total} ${currency}`]]);
  }

  async paymentMade(vendorId: string, number: string, amount: string, currency: string, reference: string, invoiceNos: string[], attachments?: EmailAttachment[]): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId, 'finance');
    await this.send(addresses, 'vendor_payment_made', { number }, '/vendor/payments', [['Payment', number], ['Amount', `${amount} ${currency}`], ['Reference', reference], ['For', invoiceNos.length === 0 ? 'An advance payment' : invoiceNos.join(', ')]], attachments);
  }

  async creditSubmitted(vendorId: string, number: string): Promise<void> {
    const { legalName } = await this.vendorAddresses(vendorId);
    await this.send(await this.staffAddress(), 'vendor_credit_submitted', { legalName, number }, '/admin/vendors/credit-memos', [['Credit note', number]]);
  }

  async creditReturned(vendorId: string, number: string, reason: string, note: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId, 'finance');
    await this.send(addresses, 'vendor_credit_returned', { number }, '/vendor/credits', [['Credit note', number], ['Reason', reason], ['What to fix', note === '' ? 'See the credit note' : note]]);
  }

  async creditRefused(vendorId: string, number: string, reason: string, note: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId, 'finance');
    await this.send(addresses, 'vendor_credit_refused', { number }, '/vendor/credits', [['Credit note', number], ['Reason', reason], ['Note', note === '' ? '-' : note]]);
  }

  async creditBooked(vendorId: string, number: string, vendorNo: string, total: string, currency: string): Promise<void> {
    const { addresses } = await this.vendorAddresses(vendorId, 'finance');
    await this.send(addresses, 'vendor_credit_booked', { number, vendorNo }, '/vendor/credits', [['Our number', number], ['Your number', vendorNo], ['Amount', `${total} ${currency}`]]);
  }
}

const utc = (when: Date): string => `${when.toISOString().replace('T', ' ').slice(0, 16)} UTC`;
