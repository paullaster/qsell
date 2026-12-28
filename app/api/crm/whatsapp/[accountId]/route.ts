import { NextResponse } from 'next/server';
import { drizzleDb } from '@/server/db/drizzle/client';
import { getContainer } from '@/server/di/container';
import { captureInbound, finishInbound } from '@/server/kernel/call-audit';
import { handleWebhook, verifyChallenge } from '@/server/domains/crm/whatsapp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const MAX_BYTES = 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Meta checks the address once, when it is set up: it sends the token we gave it and expects its challenge back as plain text. */
export async function GET(request: Request, { params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params;
  if (!UUID.test(accountId)) return new NextResponse(null, { status: 404, headers: noStore });
  const q = new URL(request.url).searchParams;
  const challenge = await verifyChallenge(drizzleDb, accountId, { mode: q.get('hub.mode'), token: q.get('hub.verify_token'), challenge: q.get('hub.challenge') });
  if (challenge === null) return new NextResponse(null, { status: 403, headers: noStore });
  return new NextResponse(challenge, { status: 200, headers: { ...noStore, 'Content-Type': 'text/plain' } });
}

/**
 * Meta posts incoming messages and delivery reports here, signed with the app secret. An unknown connection, a stopped one and a wrong
 * signature all answer 404. The post is written down as it came. A message sent twice is kept once.
 */
export async function POST(request: Request, { params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params;
  const input = await captureInbound(request, 'whatsapp', 'webhook', null, MAX_BYTES);
  return await finishInbound(input.auditId, await handle(input.rawText, input.headers['x-hub-signature-256'] ?? null, accountId));
}

async function handle(text: string, signature: string | null, accountId: string): Promise<Response> {
  if (!UUID.test(accountId)) return NextResponse.json({ ok: false }, { status: 404, headers: noStore });
  if (Buffer.byteLength(text) > MAX_BYTES) return NextResponse.json({ ok: false }, { status: 413, headers: noStore });
  const storeImage = async (data: Buffer, mime: string): Promise<string | null> => {
    const extension = /png|webp/.exec(mime)?.[0] ?? 'jpg';
    const stored = await getContainer().media.uploadImage({ data, originalName: `whatsapp.${extension}`, purpose: 'crm', visibility: 'private', actor: { id: null, email: 'whatsapp' } });
    return stored.asset.id;
  };
  const done = await handleWebhook(drizzleDb, accountId, text, signature, storeImage);
  if (done === null) return NextResponse.json({ ok: false }, { status: 404, headers: noStore });
  return NextResponse.json({ ok: true, ...done }, { headers: noStore });
}
