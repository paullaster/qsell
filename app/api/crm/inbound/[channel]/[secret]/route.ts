import { NextResponse } from 'next/server';
import { drizzleDb } from '@/server/db/drizzle/client';
import { captureInbound, finishInbound } from '@/server/kernel/call-audit';
import { companyForSecret, receiveMessage } from '@/server/domains/crm/inbox';
import { MAX_INBOUND_BODY, POSTED_CHANNELS, isInboxChannel, readInbound } from '@/lib/crm-inbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const MAX_BYTES = 256 * 1024;

/**
 * An SMS or mail provider posts an incoming message here. The address carries a secret made in CRM settings and kept only as a
 * fingerprint. A wrong secret, a secret of another channel and a stopped address all answer the same: 404. A message posted twice is
 * kept once. The post is written down as it came, with the secret replaced.
 */
export async function POST(request: Request, { params }: { params: Promise<{ channel: string; secret: string }> }) {
  const { channel, secret } = await params;
  const input = await captureInbound(request, 'crm_inbound', isInboxChannel(channel) ? channel : 'unknown', null, MAX_BYTES);
  return await finishInbound(input.auditId, await handle(request, input.rawText, channel, secret));
}

function parse(request: Request, text: string): unknown {
  const type = request.headers.get('content-type') ?? '';
  try {
    if (type.includes('application/json')) return JSON.parse(text);
    return Object.fromEntries(new URLSearchParams(text).entries());
  } catch {
    return undefined;
  }
}

async function handle(request: Request, text: string, channel: string, secret: string): Promise<Response> {
  if (!isInboxChannel(channel) || !POSTED_CHANNELS.includes(channel)) return NextResponse.json({ ok: false }, { status: 404, headers: noStore });
  const companyId = await companyForSecret(drizzleDb, channel, secret);
  if (companyId === null) return NextResponse.json({ ok: false }, { status: 404, headers: noStore });
  if (Buffer.byteLength(text) > MAX_BYTES) return NextResponse.json({ ok: false, error: 'That message is too large.' }, { status: 413, headers: noStore });
  const read = readInbound(channel, parse(request, text));
  if (!read.ok) return NextResponse.json({ ok: false, error: read.error }, { status: 422, headers: noStore });
  if (read.value.body.length > MAX_INBOUND_BODY) return NextResponse.json({ ok: false, error: 'That message is too long.' }, { status: 413, headers: noStore });
  const done = await receiveMessage(drizzleDb, companyId, read.value);
  return NextResponse.json({ ok: true, duplicate: done.duplicate }, { headers: noStore });
}
