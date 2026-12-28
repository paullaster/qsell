import { NextResponse } from 'next/server';
import { drizzleDb } from '@/server/db/drizzle/client';
import { getContainer } from '@/server/di/container';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { answerSurvey, openAlertCase, openSurvey } from '@/server/domains/crm/surveys';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const MAX_BYTES = 32 * 1024;
const ipOf = (request: Request): string => request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? request.headers.get('x-real-ip') ?? 'unknown';
const WORDS = { unknown: 'This link is not one we know.', answered: 'This survey has already been answered. Thank you.', expired: 'This link has expired.' } as const;
const STATUS = { unknown: 404, answered: 409, expired: 410 } as const;

/** The questions a customer is asked. Points and weights are never in what is sent. */
export async function GET(request: Request, { params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  if (!(await getContainer().rateLimits.hit('survey_ip', ipOf(request))).allowed) return NextResponse.json({ ok: false, error: 'Please wait a moment and try again.' }, { status: 429, headers: noStore });
  const found = await openSurvey(drizzleDb, secret);
  if (!found.ok) return NextResponse.json({ ok: false, error: WORDS[found.reason] }, { status: STATUS[found.reason], headers: noStore });
  return NextResponse.json({ ok: true, ...found.survey }, { headers: noStore });
}

/** A customer's answers. They are checked against the questions that were sent, and can be given once. */
export async function POST(request: Request, { params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  if (Number(request.headers.get('content-length') ?? '0') > MAX_BYTES) return NextResponse.json({ ok: false, error: 'Those answers are too long.' }, { status: 413, headers: noStore });
  if (!(await getContainer().rateLimits.hit('survey_ip', ipOf(request))).allowed) return NextResponse.json({ ok: false, error: 'Please wait a moment and try again.' }, { status: 429, headers: noStore });
  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return NextResponse.json({ ok: false, error: 'Those answers could not be read.' }, { status: 400, headers: noStore });
  }
  const done = await answerSurvey(drizzleDb, secret, (body as { answers?: unknown } | null)?.answers);
  if (!done.ok) return done.reason === 'invalid' ? NextResponse.json({ ok: false, error: done.error }, { status: 422, headers: noStore }) : NextResponse.json({ ok: false, error: WORDS[done.reason] }, { status: STATUS[done.reason], headers: noStore });
  if (done.alert) {
    const company = await getContainer().companySettings.ensureSeeded();
    const assign = async (tx: unknown, caseId: string) => (await getContainer().numbering.assign('crm_case', { companyId: company.id, date: businessDate(), document: { kind: 'crm_case', id: caseId } }, tx as never)).number;
    // The answer is kept whatever happens here; a case that cannot be opened is logged, not shown to the customer.
    await openAlertCase(drizzleDb, assign, company.id, done.responseId).catch((error: unknown) => console.error('[crm] the case for a low survey score could not be opened', error));
  }
  return NextResponse.json({ ok: true }, { headers: noStore });
}
