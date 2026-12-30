import type { TriggerDefinition, TriggerField } from './triggers';

/**
 * The steps of a document that one person takes and another must be able to approve: a contract is approved, goods are sent back, a
 * payment run is confirmed. Each is a trigger like any other, configured in the approval module. `table` and the two columns say where
 * to read the document's number and amount for the inbox and for the workflow's limits; they are names written here, never from a request.
 */
export interface StepTrigger extends TriggerDefinition {
  table: string;
  numberColumn: string | null;
  amountColumn: string | null;
  /** The control (Settings, per concern) that lets one person do both when no workflow applies. */
  control: string | null;
  /** When the step can be taken, as a condition on the table's row (a constant written here, never from a request). A step taken at any other time is left to the service to refuse. */
  ready: string;
}

const common: TriggerField[] = [
  { path: 'amount', label: 'Amount', type: 'number' },
  { path: 'branchId', label: 'Branch', type: 'text' },
  { path: 'requestedBy', label: 'Asked by', type: 'text' },
];

const step = (code: string, module: string, documentKind: string, label: string, table: string, numberColumn: string | null, amountColumn: string | null, control: string | null, ready: string): StepTrigger => ({ code, module, documentKind, label, fields: common, table, numberColumn, amountColumn, control, ready });

export const STEP_TRIGGERS: readonly StepTrigger[] = [
  step('po.amend', 'vendors', 'po_amendment', 'Change to a sent purchase order', 'purchase_order_amendments', null, null, 'po_amendment_proposer_decides', "status = 'pending_approval'"),
  step('contract.approve', 'vendors', 'vendor_contract', 'Vendor contract approved', 'vendor_contracts', 'number', 'max_value', 'contract_writer_approves', "status = 'pending_approval'"),
  step('requisition.approve', 'vendors', 'purchase_requisition', 'Purchase requisition approved', 'purchase_requisitions', 'number', 'estimated_total', 'requisition_writer_approves', "status = 'submitted'"),
  step('purchase_return.post', 'vendors', 'purchase_return', 'Goods sent back to a vendor, posted', 'purchase_returns', 'number', null, 'purchase_return_writer_posts', "status = 'draft'"),
  step('stock_return.post', 'vendors', 'vendor_stock_return', 'Stock returned to a vendor, posted', 'vendor_stock_returns', 'number', null, 'stock_return_writer_posts', "status = 'draft'"),
  step('landed_cost.post', 'vendors', 'landed_cost', 'Freight, duty or other charge posted', 'landed_costs', 'number', 'amount', 'landed_cost_writer_posts', "status = 'draft'"),
  step('vendor_refund.book', 'vendors', 'vendor_refund', 'Refund from a vendor booked', 'vendor_refunds', 'number', 'amount', 'vendor_refund_writer_books', "status = 'pending'"),
  step('prequal.decide', 'vendors', 'prequal_entry', 'Vendor qualification decided', 'prequal_entries', null, null, 'prequal_evaluator_decides', "status IN ('submitted', 'in_review')"),
  step('credit_memo.approve', 'vendors', 'vendor_credit_memo', 'Vendor credit memo approved', 'vendor_credit_memos', 'number', 'total', 'credit_memo_picker_approves', "state = 'received'"),
  step('bank_change.approve', 'vendors', 'vendor_bank_change', 'Change of a vendor’s bank account approved', 'vendor_bank_accounts', 'account_name', null, 'bank_change_same_person', 'approved_at IS NULL AND callback_at IS NOT NULL'),
  step('payment_run.confirm', 'vendors', 'vendor_payment_run', 'Payment run confirmed as paid', 'vendor_payment_batches', 'number', 'total', 'payment_run_releaser_confirms', "status = 'released'"),
  step('refund_file.send', 'finance', 'refund_file_send', 'Refund put in a payment file by the person who approved it', 'refund_requests', 'number', 'amount', 'refund_file_approver_sends', "status = 'approved'"),
  step('refund_file.confirm', 'finance', 'refund_file_confirm', 'Refund payment file confirmed as paid', 'refund_payment_files', 'number', null, 'refund_file_creator_confirms', "status = 'generated'"),
  step('count.approve', 'inventory', 'stock_count', 'Stock count approved', 'stock_documents', 'number', null, 'count_approver_took_part', "state = 'counted'"),
  step('transfer.approve', 'inventory', 'stock_transfer', 'Stock transfer approved', 'stock_documents', 'number', null, 'transfer_requester_approves', "state = 'requested'"),
];

/** The column that says what a document is for, where it has one, so the approver sees "Stock eggs" and not only a number. Names written here, never from a request. */
export const STEP_TITLE_COLUMN: Readonly<Record<string, string>> = {
  'requisition.approve': 'title',
  'contract.approve': 'title',
};

/**
 * The steps that are one decision, "approve this document": when the approvers agree, the step is carried out for them, in the name of the last approver, so
 * nobody has to press the button on the document a second time. The steps that post or pay stay where they are: the person who takes them does so deliberately.
 */
export const STEPS_DONE_ON_APPROVAL: readonly string[] = [
  'requisition.approve',
  'contract.approve',
  'po.amend',
  'count.approve',
  'transfer.approve',
  // The steps that post: when the approvers agree, the posting is made in the name of the last approver, so nothing is pressed again.
  'landed_cost.post',
  'purchase_return.post',
  'stock_return.post',
  'credit_memo.approve',
  'bank_change.approve',
];
