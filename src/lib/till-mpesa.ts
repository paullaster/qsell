/** The rules for taking a payment made straight to the till or paybill: which M-Pesa payment may stand for a tender of a sale. Pure; the database work is in the cash-sales domain. */

/** How far back a received payment is offered to the cashier without being asked for by its code. */
export const RECEIVED_WINDOW_MINUTES = 24 * 60;
/** Received payments shown at once. A busy till has few that match one amount. */
export const RECEIVED_SHOWN = 8;

/** An M-Pesa transaction code as the customer's message gives it: ten letters and digits. */
export const MPESA_CODE = /^[A-Z0-9]{10}$/;

/** A code as typed: spaces and case do not matter. */
export function cleanMpesaCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, '').toUpperCase() : '';
}

export const cents = (amount: number | string): number => Math.round(Number(amount) * 100);

export interface ReceivedPayment {
  state: string;
  consumed: boolean;
  /** Safaricom's own record agrees with the payment, for the amount and the shortcode. */
  confirmed: boolean;
  /** The payment went to the shortcode of the method being used. */
  rightShortcode: boolean;
  /** The payment is of the amount being taken, to the cent (a sale), or covers it (money received against what a customer owes, where more may be paid). */
  rightAmount: boolean;
  /** How the amount was compared: a sale needs the exact amount, a receipt needs a payment that covers it. */
  rule?: 'exact' | 'atLeast';
  /** The payment is through the provider of the method being used. */
  rightProvider: boolean;
}

/** Why a received payment cannot stand for this tender, in words for the cashier; null when it can. Every test must pass, with no exception. */
export function paymentProblem(p: ReceivedPayment): string | null {
  if (p.consumed || p.state === 'consumed') return 'That payment was already used.';
  if (p.state === 'rejected') return 'Safaricom did not confirm that payment.';
  if (!p.rightProvider || !p.rightShortcode) return 'That payment was not made to this till.';
  if (!p.rightAmount) return p.rule === 'atLeast' ? 'That payment is for less than the amount.' : 'That payment is for a different amount.';
  if (p.state !== 'verified' && p.state !== 'review') return 'That payment is still being confirmed with Safaricom.';
  if (!p.confirmed) return 'Safaricom has not confirmed the amount of that payment.';
  return null;
}

/** The longest a cashier waits on Safaricom's answer to a code before being told to try again. */
export const CODE_WAIT_SECONDS = 90;

export type CodeCheck =
  | { state: 'ready'; paymentId: string; amount: number; name: string | null; at: string }
  | { state: 'checking' }
  | { state: 'refused'; message: string; /** The person may close the sale on this code without confirming it, and nothing yet rules that out. */ unverifiedOk?: boolean };

/** Whether an amount must match to the cent (a sale at the till) or may be covered by a larger payment (money received against invoices, where customers overpay). */
export type AmountRule = 'exact' | 'atLeast';

export interface ReceivedView {
  paymentId: string;
  amount: number;
  /** The name Safaricom gave, when it gave one. Never a phone number or the code. */
  name: string | null;
  at: string;
}
