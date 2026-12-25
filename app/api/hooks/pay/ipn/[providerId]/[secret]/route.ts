import { getContainer } from '@/server/di/container';
import { answer, readIngest } from '@/server/domains/payments/engine/http-ingest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UNKNOWN = { transactionID: '', statusCode: '1', statusMessage: 'Not accepted' };

/**
 * Where KCB Buni sends its Instant Payment Notifications for one provider. The secret in the address belongs to the provider;
 * the notification itself must also carry KCB's signature. Only POST is answered.
 */
export async function POST(req: Request, ctx: { params: Promise<{ providerId: string; secret: string }> }) {
  const { providerId, secret } = await ctx.params;
  // Written down as it came, before anything is checked, even when the address is wrong.
  const input = await readIngest(req, 'kcb_buni');
  if (!/^[0-9a-f-]{36}$/i.test(providerId)) return await answer(input.auditId, UNKNOWN, 404);
  const reply = await getContainer().paymentEngine.kcbIpn.ingest({ providerId, secret, rawText: input.rawText, headers: input.headers, sourceIp: input.sourceIp, https: input.https });
  return await answer(input.auditId, reply.body, reply.httpStatus);
}
