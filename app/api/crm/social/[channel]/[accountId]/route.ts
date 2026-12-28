import { NextResponse } from 'next/server';
import { drizzleDb } from '@/server/db/drizzle/client';
import { captureInbound, finishInbound } from '@/server/kernel/call-audit';
import { handleSocialWebhook, verifySocialChallenge } from '@/server/domains/crm/social';
import { isSocialChannel } from '@/lib/crm-social';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const MAX_BYTES = 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Meta checks the address once, for Messenger and Instagram: the token we gave it, and its challenge back as plain text. */
export async function GET(request: Request, { params }: { params: Promise<{ channel: string; accountId: string }> }) {
  const { channel, accountId } = await params;
  if (!isSocialChannel(channel) || !UUID.test(accountId)) return new NextResponse(null, { status: 404, headers: noStore });
  const q = new URL(request.url).searchParams;
  const challenge = await verifySocialChallenge(drizzleDb, channel, accountId, { mode: q.get('hub.mode'), token: q.get('hub.verify_token'), challenge: q.get('hub.challenge') });
  if (challenge === null) return new NextResponse(null, { status: 403, headers: noStore });
  return new NextResponse(challenge, { status: 200, headers: { ...noStore, 'Content-Type': 'text/plain' } });
}

/**
 * A provider posts an incoming message. Telegram sends a secret in a header; Messenger and Instagram sign the body with the app secret.
 * An unknown connection, a stopped one and a failed check all answer 404. The post is written down as it came.
 */
export async function POST(request: Request, { params }: { params: Promise<{ channel: string; accountId: string }> }) {
  const { channel, accountId } = await params;
  const input = await captureInbound(request, `crm_${isSocialChannel(channel) ? channel : 'unknown'}`, 'webhook', null, MAX_BYTES);
  const respond = async (): Promise<Response> => {
    if (!isSocialChannel(channel) || !UUID.test(accountId)) return NextResponse.json({ ok: false }, { status: 404, headers: noStore });
    if (Buffer.byteLength(input.rawText) > MAX_BYTES) return NextResponse.json({ ok: false }, { status: 413, headers: noStore });
    const done = await handleSocialWebhook(drizzleDb, channel, accountId, input.rawText, { signature: input.headers['x-hub-signature-256'] ?? null, telegramSecret: input.headers['x-telegram-bot-api-secret-token'] ?? null });
    return done === null ? NextResponse.json({ ok: false }, { status: 404, headers: noStore }) : NextResponse.json({ ok: true, ...done }, { headers: noStore });
  };
  return await finishInbound(input.auditId, await respond());
}
