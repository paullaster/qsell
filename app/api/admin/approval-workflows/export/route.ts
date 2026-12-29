import { NextResponse } from 'next/server';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { readWorkflowFilter } from '@/server/kernel/approvals/workflow-filter';
import { MODULE_LABELS, triggerByCode } from '@/server/kernel/approvals/domain/triggers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EXPORT_MAX = 50000;
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });
const cell = (value: string | number | null): string => {
  // A spreadsheet runs what starts with = + - @ as a formula, so such text is written with a leading quote.
  const text = value === null ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const STATUS = { enabled: 'In use', draft: 'Draft', disabled: 'Switched off', retired: 'Retired' } as const;

/** GET the workflows a filter matches as a CSV file. The filter is read again here, never trusted. */
export async function GET(request: Request) {
  try {
    await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission('approvals:manage')) || !(await canPermission('reports:export'))) return fail('You do not have the right to download workflows.', 403);
  const query = new URL(request.url).searchParams;
  if (query.get('format') !== 'csv') return fail('Choose CSV.', 400);
  try {
    const container = getContainer();
    const company = await container.companySettings.ensureSeeded();
    const rows = await container.approvalConfig.exportWorkflows(company.id, readWorkflowFilter(Object.fromEntries(query.entries())), EXPORT_MAX);
    if (rows === null) return fail(`That is more than ${EXPORT_MAX.toLocaleString('en')} workflows. Narrow the list and download again.`, 413);
    const head = ['Code', 'Name', 'Module', 'Trigger', 'Status', 'Steps', 'Priority', 'Changed'];
    const lines = rows.map((w) => {
      const steps = (w.draft as { steps?: unknown[] }).steps;
      return [w.code, w.name, MODULE_LABELS[w.module] ?? w.module, triggerByCode(w.trigger)?.label ?? w.trigger, STATUS[w.status], steps?.length ?? 0, w.priority, w.updatedAt.toISOString()].map(cell).join(',');
    });
    return new NextResponse(`\uFEFF${[head.join(','), ...lines].join('\r\n')}\r\n`, {
      status: 200,
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="approval-workflows.csv"', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[approvals] workflow export', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
