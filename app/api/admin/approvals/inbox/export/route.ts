import { NextResponse } from 'next/server';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { readMyFilter } from '@/lib/my-requests';
import { buildInboxFile, isMyRequestsFormat, kindOf, MY_EXPORT_MAX } from '@/server/kernel/approvals/my-requests-export';
import { namesOfUsers } from '@/server/kernel/approvals/user-names';
import { businessTimeZone, formatBusinessTime } from '@/server/kernel/numbering/business-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/** GET what waits on the signed-in person, as the list shows it, as a file. Only the person's own entries are ever read; the filter is read again here, never trusted. */
export async function GET(request: Request) {
  let userId: string;
  try {
    userId = await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission('approvals:act')) || !(await canPermission('reports:export')))
    return fail('You do not have the right to download your approvals.', 403);
  const query = new URL(request.url).searchParams;
  const format = query.get('format');
  if (!isMyRequestsFormat(format)) return fail('Choose CSV, Excel or PDF.', 400);
  const filter = readMyFilter(Object.fromEntries(query.entries()));
  const overdueOnly = query.get('overdueOnly') === 'true';
  try {
    const container = getContainer();
    const company = await container.companySettings.ensureSeeded();
    const found = await container.approvals.inboxAll(userId, { query: filter.query, overdueOnly, sort: filter.sort }, MY_EXPORT_MAX);
    if (found === null) return fail(`That is more than ${MY_EXPORT_MAX.toLocaleString('en')} approvals. Narrow the list and download again.`, 413);
    const what = await container.approvals.describeMany(found);
    const names = await namesOfUsers(found.map((r) => r.requestedBy));
    const now = new Date();
    const file = await buildInboxFile(
      found.map((r) => ({
        title: what.get(`${r.documentKind}:${r.documentId}`)?.title ?? kindOf(r.trigger),
        kind: kindOf(r.trigger),
        askedBy: names.get(r.requestedBy) ?? '',
        amount: Number(r.amount),
        waitingSince: r.waitingSince.toISOString().slice(0, 10),
        overdue: r.dueAt !== null && r.dueAt.getTime() < now.getTime(),
      })),
      format,
      { company: company.tradingName, query: filter.query, overdueOnly, sort: filter.sort, now, timeZone: businessTimeZone(), printedAt: formatBusinessTime(now) },
    );
    return new NextResponse(new Uint8Array(file.content), {
      status: 200,
      headers: {
        'Content-Type': file.mime,
        'Content-Disposition': `attachment; filename="${file.fileName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('[approvals] inbox export', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
