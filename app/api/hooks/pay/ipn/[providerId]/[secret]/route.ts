import { getContainer } from '@/server/di/container';
import { readIngest } from '@/server/domains/payments/engine/http-ingest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UNKNOWN = { transactionID: '', statusCode: '1', statusMessage: 'Not accepted' };

/**
 * Where KCB Buni sends its Instant Payment Notifications for one provider. The secret in the address belongs to the provider;
 * the notification itself must also carry KCB's signature. Only POST is answered.
 */
export async function POST(req: Request, ctx: { params: Promise<{ providerId: string; secret: string }> }) {
  const { providerId, secret } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(providerId)) return Response.json(UNKNOWN, { status: 404 });
  const input = await readIngest(req);
  const reply = await getContainer().paymentEngine.kcbIpn.ingest({ providerId, secret, rawText: input.rawText, headers: input.headers, sourceIp: input.sourceIp, https: input.https });
  return Response.json(reply.body, { status: reply.httpStatus });
}
