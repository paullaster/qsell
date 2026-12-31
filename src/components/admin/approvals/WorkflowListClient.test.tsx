// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock('@/components/business-time', () => ({ useWhen: () => (iso: string | null | undefined) => (typeof iso === 'string' ? iso.slice(0, 10) : '') }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({
  ChoicePicker: ({ label, onChoice }: { label: string; onChoice: (c: { id: string; label: string }) => void }) => (
    <button type="button" onClick={() => onChoice({ id: label === 'Module' ? 'sales' : 'x', label })}>{`Pick ${label}`}</button>
  ),
}));
vi.mock('../settings/numbering/ReasonField', () => ({
  ReasonField: ({ onChange }: { onChange: (v: { code: string; text: string }) => void }) => <button type="button" onClick={() => onChange({ code: 'POLICY_CHANGE', text: '' })}>Pick a reason</button>,
}));
const page = vi.fn();
const totals = vi.fn();
const bulk = vi.fn();
vi.mock('@/server/kernel/approvals/actions', () => ({
  workflowsPageAction: (...a: unknown[]) => page(...a) as unknown,
  workflowTotalsAction: (...a: unknown[]) => totals(...a) as unknown,
  workflowBulkAction: (...a: unknown[]) => bulk(...a) as unknown,
}));
vi.mock('@/server/kernel/approvals/domain/triggers', () => ({ MODULE_LABELS: { sales: 'Sales', vendors: 'Vendors and payables' } }));

import { WorkflowListClient } from './WorkflowListClient';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const wf = (id: string, over: Record<string, unknown> = {}) => ({ id, code: `C-${id}`, name: `Workflow ${id}`, module: 'sales', triggerCode: 't', triggerLabel: 'Sales order submitted', status: 'enabled', priority: 100, branchId: null, branchLabel: null, version: 1, stepCount: 2, hasUnpublishedChanges: false, updatedAt: '2026-12-01T10:00:00.000Z', ...over });
const rows = [wf('a'), wf('b', { status: 'draft', version: null, hasUnpublishedChanges: true }), wf('c', { status: 'disabled', stepCount: 0 })];

async function show() {
  totals.mockResolvedValue({ ok: true, data: { total: 3, enabled: 1, draft: 1, disabled: 1, unpublished: 1, noSteps: 1 } });
  const first = Promise.resolve({ ok: true as const, data: { rows, nextCursor: null } });
  await act(async () => {
    render(<Suspense fallback={null}><WorkflowListClient firstPage={first as never} /></Suspense>);
    await first;
  });
}
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name: `Select ${name}` }));
const bar = () => within(screen.getByTestId('bulk-bar'));

describe('the approval workflows list', () => {
  it('shows each workflow once, with its module, branch, steps and whether it has unpublished changes', async () => {
    await show();
    expect(screen.getAllByTestId('workflow-row')).toHaveLength(3);
    expect(screen.getAllByText('All branches').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Unpublished changes').length).toBeGreaterThan(0);
    expect(screen.queryByText('—')).toBeNull();
  });

  it('shows figures over the whole list from the server', async () => {
    await show();
    await waitFor(() => expect(totals).toHaveBeenCalled());
    expect(await screen.findByText('With no approver step')).toBeTruthy();
  });

  it('asks the server for a new page when a choice narrows the list', async () => {
    page.mockResolvedValue({ ok: true, data: { rows: [rows[0]], nextCursor: null } });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Pick Module' }));
    await waitFor(() => expect(page).toHaveBeenCalledWith(expect.objectContaining({ module: 'sales', cursor: null })));
  });

  it('counts, for the ticked workflows, only those a step can reach', async () => {
    await show();
    tick('Workflow a');
    tick('Workflow b');
    tick('Workflow c');
    expect(bar().getByRole('button', { name: /^Publish… \(1\)/ })).toBeTruthy();
    expect(bar().getByRole('button', { name: /^Switch on… \(1\)/ })).toBeTruthy();
    expect(bar().getByRole('button', { name: /^Switch off… \(1\)/ })).toBeTruthy();
    expect(bar().getByRole('button', { name: /^Retire… \(3\)/ })).toBeTruthy();
  });

  it('needs a reason, runs the step on the ticked ones and names any that were refused', async () => {
    bulk.mockResolvedValue({ ok: true, data: { words: 'switched off', results: [{ id: 'a', name: 'Workflow a', ok: true }, { id: 'c', name: 'Workflow c', ok: false, error: 'It is not in use.' }] } });
    page.mockResolvedValue({ ok: true, data: { rows, nextCursor: null } });
    await show();
    tick('Workflow a');
    fireEvent.click(bar().getByRole('button', { name: /^Switch off…/ }));
    const submit = screen.getByRole('button', { name: 'Switch off 1 workflow' });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Pick a reason' }));
    fireEvent.click(submit);
    await waitFor(() => expect(bulk).toHaveBeenCalledWith({ action: 'disable', ids: ['a'], reason: { code: 'POLICY_CHANGE', text: '' } }));
    expect((await screen.findByRole('status')).textContent).toContain('1 of 2 workflows switched off.');
    expect(screen.getByText(/Workflow c: It is not in use\./)).toBeTruthy();
  });

  it('says plainly that there are none when the company has none', async () => {
    totals.mockResolvedValue({ ok: true, data: { total: 0, enabled: 0, draft: 0, disabled: 0, unpublished: 0, noSteps: 0 } });
    const first = Promise.resolve({ ok: true as const, data: { rows: [], nextCursor: null } });
    await act(async () => {
      render(<Suspense fallback={null}><WorkflowListClient firstPage={first as never} /></Suspense>);
      await first;
    });
    expect(screen.getByText(/every document goes ahead without approval/)).toBeTruthy();
  });
});
