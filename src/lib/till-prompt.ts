/**
 * An M-Pesa prompt sent to the customer's phone from the till, for one part (or all) of a counter sale. Pure rules: what may be asked for,
 * where a prompt stands, and what the cashier is told. The sale is rung up unpaid first, so a prompt always belongs to a sale that exists.
 */
import { PROMPT_FAILED_WORDS, PROMPT_WAIT_SECONDS } from '@/lib/door-payment';

/** Prompts for one sale: after that, another way of paying. */
export const MAX_TILL_PROMPTS = 5;

const IN_FLIGHT = ['initiated', 'pending', 'awaiting_redirect'] as const;
const cents = (amount: number): number => Math.round(amount * 100);

export interface TillPromptFacts {
  methodKind: string;
  amount: number;
  /** The sale's total, and what earlier prompts on it have already taken (paid, not yet counted into a finished sale). */
  total: number;
  alreadyPrompted: number;
  /** The number, already read as a Kenyan mobile number; null when it is not one. */
  phone: string | null;
  promptsSent: number;
  lastAttempt: { status: string; ageSeconds: number } | null;
  /** The sale has been paid already. */
  paid: boolean;
}

/** Why a prompt cannot be sent now, in words, or null when it can. */
export function tillPromptProblem(f: TillPromptFacts): string | null {
  if (f.paid) return 'This sale is already paid.';
  if (f.methodKind !== 'mobile_money') return 'A prompt can only be sent for an M-Pesa payment.';
  if (!Number.isFinite(f.amount) || f.amount <= 0 || Math.abs(f.amount * 100 - Math.round(f.amount * 100)) > 1e-6) return 'Give the amount as more than nothing, with at most two decimals.';
  if (cents(f.amount) > cents(f.total) - cents(f.alreadyPrompted)) return 'M-Pesa cannot be more than what is still to pay on the sale.';
  if (f.phone === null) return 'Type the number the customer will pay from, for example 0712 345 678.';
  if (f.promptsSent >= MAX_TILL_PROMPTS) return `${String(MAX_TILL_PROMPTS)} prompts have been sent for this sale. Take the payment another way.`;
  if (f.lastAttempt !== null && (IN_FLIGHT as readonly string[]).includes(f.lastAttempt.status) && f.lastAttempt.ageSeconds < PROMPT_WAIT_SECONDS) {
    return 'A prompt was just sent. Wait for the customer to answer it, or for it to time out.';
  }
  return null;
}

export type TillPromptState = 'waiting' | 'paid' | 'failed';

/** Where one prompt stands, from its payment attempt. */
export function tillPromptState(attemptStatus: string): TillPromptState {
  if (attemptStatus === 'successful') return 'paid';
  if ((IN_FLIGHT as readonly string[]).includes(attemptStatus)) return 'waiting';
  return 'failed';
}

export const tillPromptFailure = (attemptStatus: string, error: string | null): string => PROMPT_FAILED_WORDS[attemptStatus] ?? (error !== null && error.trim() !== '' ? error : 'The payment did not go through.');
