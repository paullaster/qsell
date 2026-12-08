import { lineKey } from '@/lib/shop-units';
import { eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { users } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { composeEmail } from '@/server/domains/email-templates/compose';
import { resolvePublicBaseUrl } from '@/server/domains/auth/account-service';
import { usableEmail } from '@/lib/order-emails';
import { cartReminderEmail } from '@/lib/shop-cart';
import { orElse } from '@/lib/values';
import { ShopCartService } from './service';

export const REMINDER_SWEEP_BATCH = 100;

/** The carts that are due a reminder now, for the sweep to queue one job each. */
export async function dueCartReminders(now: Date): Promise<{ userId: string; updatedAt: Date }[]> {
  return await ShopCartService.abandoned(now, REMINDER_SWEEP_BATCH);
}

/**
 * Writes to one shopper about the cart they left. The rules are checked again at the moment of sending (the cart may have changed,
 * been emptied or ordered since it was queued), and the reminder is recorded only after the mail was accepted, so a mail server that
 * is down means a retry and never a lost reminder. `updatedAt` is the state of the cart the reminder was decided for.
 */
export async function sendCartReminder(userId: string, updatedAt: Date, now: Date): Promise<'sent' | 'not_due' | 'no_address' | 'nothing_to_show'> {
  const due = (await ShopCartService.abandoned(now, 1, drizzleDb, userId)).find((c) => Math.abs(c.updatedAt.getTime() - updatedAt.getTime()) < 1000);
  if (due === undefined) return 'not_due';
  const [user] = await drizzleDb.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, userId));
  const to = usableEmail(user?.email);
  // A cart that cannot be written about is settled, or the sweep would queue it again every time.
  if (user === undefined || to === null) {
    await ShopCartService.markReminded(userId, updatedAt, now);
    return 'no_address';
  }
  const lines = await ShopCartService.get(userId);
  const names = await ShopCartService.namesOf(lines.map((line) => line.productId));
  const unitWords = await ShopCartService.unitWords(lines);
  const items = lines.flatMap((line) => {
    const name = names.get(line.productId);
    if (name === undefined) return [];
    const unit = unitWords.get(lineKey(line.productId, line.unitId));
    // A carton that is no longer offered is not written about.
    if (line.unitId !== undefined && unit === undefined) return [];
    return [{ name, quantity: unit === undefined ? String(line.quantity) : `${String(line.quantity)} ${unit}` }];
  });
  if (items.length === 0) {
    await ShopCartService.markReminded(userId, updatedAt, now);
    return 'nothing_to_show';
  }
  const token = await ShopCartService.optoutTokenOf(userId);
  if (token === null) return 'not_due';
  const c = getContainer();
  const settings = await c.companySettings.ensureSeeded();
  const base = resolvePublicBaseUrl(settings.publicBaseUrl);
  const cartUrl = `${base}/checkout`;
  const parts = cartReminderEmail({ tradingName: orElse(settings.tradingName, 'our shop'), customerName: user.name, items, cartUrl, stopUrl: `${base}/cart/reminders-off?token=${token}` });
  const message = await composeEmail({ key: parts.key, vars: parts.vars, details: parts.details, actionUrl: cartUrl });
  await c.email.send({ to, ...message });
  await ShopCartService.markReminded(userId, updatedAt, now);
  return 'sent';
}
