import type { IngestReply } from './payment-engine';
import { recordAnswer, recordInbound } from '@/server/kernel/call-audit';
import { firstFilled } from '@/lib/values';

/**
 * What an inbound request looked like, in the form the engine records. The request is written to the call audit log here, as it came,
 * before anything is read from it; `auditId` is what the answer is added to.
 */
export async function readIngest(req: Request, provider = 'payments') {
  const rawText = req.method === 'GET' ? '' : await req.text();
  const headers = Object.fromEntries(req.headers.entries());
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const sourceIp = firstFilled(forwarded, req.headers.get('x-real-ip'));
  const proto = req.headers.get('x-forwarded-proto') ?? new URL(req.url).protocol.replace(':', '');
  const query = Object.fromEntries(new URL(req.url).searchParams.entries());
  const url = new URL(req.url);
  const auditId = await recordInbound({ provider, operation: 'callback', method: req.method, path: `${url.pathname}${url.search}`, headers, rawText, sourceIp });
  return { rawText, headers, sourceIp, https: proto === 'https', method: req.method, query, auditId };
}

/** The answer to an inbound call, added to its audit record as it is sent. */
export async function answer(auditId: string | null, body: unknown, httpStatus: number): Promise<Response> {
  const text = JSON.stringify(body);
  await recordAnswer(auditId, { status: httpStatus, text });
  return new Response(text, { status: httpStatus, headers: { 'content-type': 'application/json' } });
}

export const reply = (r: IngestReply, input?: { auditId: string | null }) => answer(input?.auditId ?? null, r.body, r.httpStatus);
