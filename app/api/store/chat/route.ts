import { NextResponse } from 'next/server';
import { drizzleDb } from '@/server/db/drizzle/client';
import { getContainer } from '@/server/di/container';
import { chatEnabled, visitorReads, visitorWrites } from '@/server/domains/crm/webchat';
import { CrmError } from '@/server/domains/crm/contacts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const MAX_BYTES = 4 * 1024;

const ipOf = (request: Request): string => request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? request.headers.get('x-real-ip') ?? 'unknown';

/** The visitor's own thread, after the last line they have. Without a token made by this server there is nothing to read. */
export async function GET(request: Request) {
  const company = await getContainer().companySettings.ensureSeeded();
  const q = new URL(request.url).searchParams;
  const after = Number(q.get('after') ?? '0');
  const lines = await visitorReads(drizzleDb, company.id, q.get('token'), Number.isFinite(after) && after > 0 ? after : 0);
  return NextResponse.json({ ok: true, lines }, { headers: noStore });
}

/** A visitor writes. Limited by address, size and a hidden field; the chat must be switched on in the CRM settings. */
export async function POST(request: Request) {
  if (Number(request.headers.get('content-length') ?? '0') > MAX_BYTES) return NextResponse.json({ ok: false, error: 'That message is too long.' }, { status: 413, headers: noStore });
  const company = await getContainer().companySettings.ensureSeeded();
  const verdict = await getContainer().rateLimits.hit('web_chat_ip', ipOf(request));
  if (!verdict.allowed) return NextResponse.json({ ok: false, error: 'You are writing very fast. Wait a moment and try again.' }, { status: 429, headers: { ...noStore, 'Retry-After': String(verdict.retryAfterSeconds) } });
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(await request.text());
    if (typeof parsed === 'object' && parsed !== null) body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: 'That message could not be read.' }, { status: 400, headers: noStore });
  }
  try {
    const done = await visitorWrites(drizzleDb, company.id, { token: body.token, name: body.name, text: body.text, trap: body.website });
    if (done.refused !== null) return NextResponse.json({ ok: false, error: done.refused, token: done.token }, { status: 422, headers: noStore });
    return NextResponse.json({ ok: true, token: done.token }, { headers: noStore });
  } catch (error) {
    if (error instanceof CrmError) return NextResponse.json({ ok: false, error: error.message }, { status: 409, headers: noStore });
    throw error;
  }
}

/** Whether the chat box should be shown, and its greeting, for the shop's own page. */
export async function HEAD() {
  const company = await getContainer().companySettings.ensureSeeded();
  const { enabled } = await chatEnabled(drizzleDb, company.id);
  return new NextResponse(null, { status: enabled ? 200 : 204, headers: noStore });
}
