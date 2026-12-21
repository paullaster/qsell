import { NextResponse } from 'next/server';
import { getContainer } from '@/server/di/container';
import { captureInbound, finishInbound } from '@/server/kernel/call-audit';
import { MAX_FEED_BYTES } from '@/server/domains/finance/domain/bank-feed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

/**
 * POST JSON statement lines from a bank (or a script, or an aggregator) to one bank account's feed. The address carries a secret
 * that is shown once, when the feed is made, and kept only as a fingerprint. A wrong secret, an unknown account and a feed that
 * is switched off all answer the same: 404. A delivery sent twice changes nothing the second time.
 */
export async function POST(request: Request, { params }: { params: Promise<{ accountId: string; secret: string }> }) {
  const { accountId, secret } = await params;
  // The request is written down as it came, before it is read as a feed; the answer is added when it is sent.
  const input = await captureInbound(request, 'bank_feed', 'statement_lines');
  return await finishInbound(input.auditId, await handle(request, input, accountId, secret));
}

async function handle(request: Request, input: { rawText: string; sourceIp: string | null }, accountId: string, secret: string): Promise<Response> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_FEED_BYTES) {
    return NextResponse.json({ ok: false, error: 'That delivery is larger than 5 MB. Send fewer lines at a time.' }, { status: 413, headers: noStore });
  }
  const text = input.rawText;
  if (Buffer.byteLength(text) > MAX_FEED_BYTES) {
    return NextResponse.json({ ok: false, error: 'That delivery is larger than 5 MB. Send fewer lines at a time.' }, { status: 413, headers: noStore });
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  const out = await getContainer().finance.bankFeeds.ingest(accountId, secret, body, { ip: input.sourceIp });
  if (!out.ok) return NextResponse.json({ ok: false, error: out.error }, { status: out.status, headers: noStore });
  return NextResponse.json({ ok: true, ...out.result }, { headers: noStore });
}
