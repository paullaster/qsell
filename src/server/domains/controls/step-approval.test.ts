import { execSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { STEP_TRIGGERS } from '@/server/kernel/approvals/domain/step-triggers';
import { TRIGGERS, triggerByCode } from '@/server/kernel/approvals/domain/triggers';
import { CONTROLS } from './registry';

/** Controls whose second person is already asked through a trigger that existed before the steps were added. */
const COVERED_ELSEWHERE: Record<string, string> = {
  invoice_linker_approves: 'vendor.invoice',
  invoice_enterer_approves: 'vendor.invoice',
  petty_voucher_writer_approves: 'petty_cash.voucher',
  petty_replenishment_writer_approves: 'vendor.payment',
  credit_adjustment_requester_decides: 'credit_adjustment.requested',
  refund_approver_pays: 'refund.payout',
};
/** Counting a line a second time by another person is a way of counting, not a decision that someone approves. */
const NOT_AN_APPROVAL = new Set(['count_second_counter_same']);

describe('the steps one person takes and another approves', () => {
  it('are triggers of the approval module with their own kind of document, each named once', () => {
    expect(new Set(STEP_TRIGGERS.map((s) => s.code)).size).toBe(STEP_TRIGGERS.length);
    expect(new Set(STEP_TRIGGERS.map((s) => s.documentKind)).size).toBe(STEP_TRIGGERS.length);
    for (const s of STEP_TRIGGERS) {
      expect(triggerByCode(s.code), s.code).toMatchObject({ documentKind: s.documentKind, label: s.label });
      expect(TRIGGERS.filter((t) => t.documentKind === s.documentKind)).toHaveLength(1);
    }
  });

  it('are asked about where the step is taken, and every control has a step, an older trigger, or a reason it has none', () => {
    const used = execSync(String.raw`grep -rhoE "step: '[a-z_.]+'" src/server --include=*.ts --exclude=*.test.ts || true`, { encoding: 'utf8' });
    for (const s of STEP_TRIGGERS) expect(used, `${s.code} is never asked about`).toContain(`step: '${s.code}'`);
    const stepControls = new Set(STEP_TRIGGERS.map((s) => s.control));
    for (const c of CONTROLS) {
      if (stepControls.has(c.key) || NOT_AN_APPROVAL.has(c.key)) continue;
      const trigger = COVERED_ELSEWHERE[c.key];
      expect(trigger, `${c.key} has neither a step nor an older trigger`).toBeDefined();
      expect(triggerByCode(trigger ?? ''), c.key).toBeDefined();
    }
  });
});
