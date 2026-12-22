/**
 * The separations of duty the code can enforce and a company may relax: who must not also approve, post, pay or confirm what they
 * prepared. Each is on by default; a company with fewer people turns the ones it cannot keep off, on the settings page of that concern.
 * The code holds the mechanism; the company holds the policy.
 */
export type ControlConcern = 'purchasing' | 'payments' | 'petty_cash' | 'stock' | 'receivables';

export interface ControlDefinition {
  key: string;
  concern: ControlConcern;
  /** What the company may allow, as a sentence that completes "Allow…". */
  label: string;
  hint: string;
}

export const CONTROLS: readonly ControlDefinition[] = [
  { key: 'po_amendment_proposer_decides', concern: 'purchasing', label: 'The person who proposed a change to an order may also decide it', hint: 'Left off, someone else decides every change that needs a decision.' },
  { key: 'contract_writer_approves', concern: 'purchasing', label: 'The person who wrote a vendor contract may also approve it', hint: 'Left off, another person approves or decides every contract.' },
  { key: 'requisition_writer_approves', concern: 'purchasing', label: 'The person who wrote a purchase requisition may also approve it', hint: 'Left off, another person approves or decides every requisition.' },
  { key: 'purchase_return_writer_posts', concern: 'purchasing', label: 'The person who wrote a return to a vendor may also post it', hint: 'Left off, another person posts every return of goods to a vendor.' },
  { key: 'stock_return_writer_posts', concern: 'purchasing', label: 'The person who wrote a stock return may also post it', hint: 'Left off, another person posts every stock return.' },
  { key: 'landed_cost_writer_posts', concern: 'purchasing', label: 'The person who wrote a landed cost charge may also post it', hint: 'Left off, another person posts every landed cost charge.' },
  { key: 'vendor_refund_writer_books', concern: 'purchasing', label: 'The person who asked for a refund from a vendor may also book it', hint: 'Left off, another person books every refund from a vendor.' },
  { key: 'prequal_evaluator_decides', concern: 'purchasing', label: 'A person who evaluated a vendor application may also decide it', hint: 'Left off, someone who took no part in the evaluation decides.' },
  { key: 'credit_memo_picker_approves', concern: 'purchasing', label: 'The person who picked up a vendor credit memo may also approve it', hint: 'Left off, another person approves every credit memo.' },
  { key: 'invoice_enterer_approves', concern: 'purchasing', label: 'The person who recorded a supplier invoice for a vendor may also approve it', hint: 'Left off, another person approves every invoice a staff member recorded on a vendor’s behalf.' },
  { key: 'invoice_linker_approves', concern: 'purchasing', label: 'The person who linked or matched a supplier invoice may also approve it', hint: 'Left off, another person approves every supplier invoice.' },
  { key: 'bank_change_same_person', concern: 'purchasing', label: 'The person who asked for, or called back about, a vendor bank change may also approve it', hint: 'Left off, a different person approves every change of a vendor’s bank account.' },
  { key: 'payment_run_releaser_confirms', concern: 'payments', label: 'The person who released a payment run may also confirm it was paid', hint: 'Left off, another person confirms every payment run.' },
  { key: 'petty_replenishment_writer_approves', concern: 'petty_cash', label: 'The person who asked for a top-up of a float may also approve it', hint: 'Left off, another person approves every top-up.' },
  { key: 'petty_voucher_writer_approves', concern: 'petty_cash', label: 'The person who wrote a petty cash voucher may also approve it', hint: 'Left off, another person approves every voucher.' },
  { key: 'count_second_counter_same', concern: 'stock', label: 'The same person may do the first and the second count of a line', hint: 'Left off, the second count of a line is by someone else.' },
  { key: 'count_approver_took_part', concern: 'stock', label: 'A person who took part in a stock count may also approve it', hint: 'Left off, someone who did not count approves every count.' },
  { key: 'transfer_requester_approves', concern: 'stock', label: 'The person who asked for a stock transfer may also approve it', hint: 'Left off, someone else approves every transfer.' },
  { key: 'refund_approver_pays', concern: 'receivables', label: 'The person who approved a customer refund may also record or send its payment', hint: 'Left off, another person pays every approved refund.' },
  { key: 'refund_file_approver_sends', concern: 'receivables', label: 'The person who approved a refund may also send it to the bank in a payment file', hint: 'Left off, another person sends the payment file.' },
  { key: 'refund_file_creator_confirms', concern: 'receivables', label: 'The person who made a refund payment file may also confirm the bank paid it', hint: 'Left off, another person confirms the bank paid.' },
  { key: 'credit_adjustment_requester_decides', concern: 'receivables', label: 'The person who asked for a credit adjustment may also decide it', hint: 'Left off, another person decides every credit adjustment request.' },
];

export const CONTROL_KEYS = CONTROLS.map((c) => c.key);
export const controlsOf = (concern: ControlConcern): ControlDefinition[] => CONTROLS.filter((c) => c.concern === concern);
