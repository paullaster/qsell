// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkflowTestPanel } from './WorkflowTestPanel';

vi.mock('@/server/kernel/approvals/actions', () => ({ simulateAction: vi.fn() }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label, source }: { label: string; source: string }) => <input aria-label={label} data-source={source} readOnly /> }));
afterEach(cleanup);

const def = { conditions: null, steps: [] } as never;

describe('trying a workflow on an example', () => {
  it('chooses a vendor, a customer, a currency, a branch and the person from the company’s own lists, never typed', () => {
    const out = render(<WorkflowTestPanel triggerCode="vendor.invoice" def={def} />);
    expect(out.getByLabelText('Vendor').getAttribute('data-source')).toBe('approval-vendors');
    expect(out.getByLabelText('Currency').getAttribute('data-source')).toBe('approval-currencies');
    expect(out.getByLabelText('Branch').getAttribute('data-source')).toBe('approval-branches');
    expect(out.getByLabelText('Requested by').getAttribute('data-source')).toBe('approval-users');
    // A typed box would have no source: only the amount is a number the person types.
    const typed = Array.from(out.container.querySelectorAll('input')).filter((i) => !i.hasAttribute('data-source') && i.type !== 'checkbox');
    expect(typed.map((i) => i.type)).toEqual(['number']);
  });

  it('chooses a customer for a sale from the customers', () => {
    const out = render(<WorkflowTestPanel triggerCode="sales_order.submitted" def={def} />);
    expect(out.getByLabelText('Customer').getAttribute('data-source')).toBe('approval-customers');
  });
});
