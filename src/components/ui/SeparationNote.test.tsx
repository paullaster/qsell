// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Separation } from '@/lib/separation';
import { SeparationNote } from './SeparationNote';

afterEach(cleanup);
const sep = (over: Partial<Separation> = {}): Separation => ({ own: true, allowed: false, workflow: 'none', concern: 'purchasing', ...over });

describe('the note in place of a step the person may not take', () => {
  it('says what the person did, that another person takes the step, and links to the setting and to the workflows', () => {
    const out = render(<SeparationNote sep={sep()} did="wrote this contract" verb="approve" />);
    expect(out.container.textContent).toBe('You wrote this contract, so another person approves it. To approve it yourself, turn that on under Settings, Purchases, Approval, or set up who approves it under Approval workflows.');
    expect(out.getByRole('link', { name: 'Settings, Purchases, Approval' }).getAttribute('href')).toBe('/admin/settings/purchases/approval');
    expect(out.getByRole('link', { name: 'Approval workflows' }).getAttribute('href')).toBe('/admin/settings/approvals/workflows');
  });

  it('points at the settings of the right concern', () => {
    const out = render(<SeparationNote sep={sep({ concern: 'receivables' })} did="approved this refund" verb="pay" />);
    expect(out.getByRole('link', { name: 'Settings, Refunds and credits' }).getAttribute('href')).toBe('/admin/settings/finance/refunds');
  });

  it('says nothing when the step is open to the person, because the company allowed it or a workflow covers it', () => {
    expect(render(<SeparationNote sep={sep({ allowed: true })} did="wrote this contract" verb="approve" />).container.textContent).toBe('');
    cleanup();
    expect(render(<SeparationNote sep={sep({ workflow: 'covered' })} did="wrote this contract" verb="approve" />).container.textContent).toBe('');
    cleanup();
    expect(render(<SeparationNote sep={sep({ own: false })} did="wrote this contract" verb="approve" />).container.textContent).toBe('');
  });

  it('says the approvers are deciding while a workflow waits, and that the inbox decides when a workflow holds the document', () => {
    expect(render(<SeparationNote sep={sep({ workflow: 'waiting' })} did="wrote this contract" verb="approve" />).getByRole('status').textContent).toContain('Sent to the approvers');
    cleanup();
    expect(render(<SeparationNote sep={sep({ workflow: 'held' })} did="wrote this order" verb="approve" />).getByRole('status').textContent).toBe('An approval workflow covers this, so it is decided in the Approvals inbox.');
  });
});
