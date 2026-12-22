import { has } from '@/lib/values';
import { getContainer } from '@/server/di/container';
import { answer, readIngest, reply } from '@/server/domains/payments/engine/http-ingest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Pesapal notifications sent to an address with no secret in it (as registered before payments had their
 * own addresses). Nothing here is believed: the notification is written down, the payment it names is
 * found by Pesapal's tracking id, and that payment is counted only after Pesapal itself confirms it.
 */
async function handle(req: Request) {
  const input = await readIngest(req, 'pesapal');
  let body: Record<string, unknown>;
  try {
    body = has(input.rawText) ? (JSON.parse(input.rawText) as Record<string, unknown>) : {};
  } catch {
    body = {};
  }
  const named = [body.OrderTrackingId, body.orderTrackingId, input.query.OrderTrackingId].find((v): v is string => typeof v === 'string' && v !== '');
  const trackingId = named ?? '';
  if (trackingId === '') return await answer(input.auditId, { success: false, message: 'No order tracking id' }, 400);
  return await reply(await getContainer().paymentEngine.ingestAttemptCallback({ ...input, trackingId }), input);
}

export const POST = handle;
export const GET = handle;
