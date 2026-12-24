/**
 * Where a payment voucher stands and the one thing to do next, from the voucher, the person looking and what they may do.
 * Pure: the screen draws what comes back.
 */
import type { VoucherStatus } from './vendor-payment';

export type NextStep =
  | 'draft'
  | 'approve'
  | 'wait_other_approver'
  | 'wait_permission_to_approve'
  | 'wait_workflow'
  | 'pay'
  | 'wait_payer'
  | 'paid'
  | 'reversed'
  | 'cancelled';

export interface FlowFacts {
  status: VoucherStatus;
  createdBy: string | null;
  inWorkflow: boolean;
  me: string | null;
  can: { approve: boolean; release: boolean; approveOwn?: boolean };
}

export function nextStepOf(f: FlowFacts): NextStep {
  switch (f.status) {
    case 'draft':
      return 'draft';
    case 'pending_approval':
      if (f.inWorkflow) return 'wait_workflow';
      if (!f.can.approve) return 'wait_permission_to_approve';
      return f.me !== null && f.me === f.createdBy && f.can.approveOwn !== true ? 'wait_other_approver' : 'approve';
    case 'approved':
      return f.can.release ? 'pay' : 'wait_payer';
    case 'paid':
      return 'paid';
    case 'reversed':
      return 'reversed';
    case 'cancelled':
      return 'cancelled';
  }
}

export type StepState = 'done' | 'current' | 'waiting' | 'stopped';
export interface FlowStep {
  id: 'prepared' | 'approved' | 'paid';
  label: string;
  state: StepState;
  at: string | null;
  by: string | null;
}

const CURSOR: Record<Exclude<VoucherStatus, 'cancelled'>, number> = { draft: 0, pending_approval: 1, approved: 2, paid: 3, reversed: 3 };

function stateAt(index: number, status: VoucherStatus, approvedAt: string | null): StepState {
  if (status === 'cancelled') return index < (approvedAt === null ? 1 : 2) ? 'done' : 'stopped';
  const cursor = CURSOR[status];
  if (index < cursor) return 'done';
  return index === cursor ? 'current' : 'waiting';
}

/** The three steps of a voucher. A reversed voucher shows all three done and a cancelled one stops where it had got to. */
export function stepsOf(f: {
  status: VoucherStatus;
  createdAt: string;
  approvedAt: string | null;
  paidAt: string | null;
  createdName: string | null;
  approvedName: string | null;
  paidName: string | null;
}): FlowStep[] {
  return [
    { id: 'prepared', label: 'Prepared', state: stateAt(0, f.status, f.approvedAt), at: f.createdAt, by: f.createdName },
    { id: 'approved', label: 'Approved', state: stateAt(1, f.status, f.approvedAt), at: f.approvedAt, by: f.approvedName },
    { id: 'paid', label: 'Paid', state: stateAt(2, f.status, f.approvedAt), at: f.paidAt, by: f.paidName },
  ];
}
