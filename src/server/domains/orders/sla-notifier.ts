import type { CompanySettingsRepository } from '@/server/domains/company/repository';
import { resolvePublicBaseUrl } from '@/server/domains/auth/account-service';
import { composeEmail } from '@/server/domains/email-templates/compose';
import type { EmailPort } from '@/server/ports/communications';
import { durationWords } from '@/lib/order-sla';
import { ORDER_STAGES, isOrderStage } from '@/lib/order-stages';

export interface LateOrder {
  orderNumber: string;
  stage: string;
  waitedMinutes: number;
}

const LISTED = 20;

/**
 * The mail about orders that waited too long. One message per sweep and level, listing the oldest orders and how many more there
 * are, so a bad hour is one mail and not hundreds. A mail that cannot be sent is logged and never undoes the breach: it is on the
 * Order flow panel regardless.
 */
export class OrderSlaNotifier {
  constructor(
    private readonly email: EmailPort,
    private readonly company: CompanySettingsRepository,
  ) {}

  async send(level: 'raised' | 'escalated', orders: readonly LateOrder[], to: readonly string[]): Promise<void> {
    if (orders.length === 0) return;
    try {
      const settings = await this.company.ensureSeeded();
      const recipients = [...new Set((to.length === 0 ? [settings.email] : [...to]).map((a) => a.trim().toLowerCase()).filter((a) => a !== ''))];
      if (recipients.length === 0) return;
      const store = settings.tradingName.trim() === '' ? 'our store' : settings.tradingName;
      const url = `${resolvePublicBaseUrl(settings.publicBaseUrl)}/admin/orders`;
      const many = orders.length === 1 ? '1 order has' : `${String(orders.length)} orders have`;
      const details: (readonly [string, string])[] = orders.slice(0, LISTED).map((o) => [o.orderNumber, `${isOrderStage(o.stage) ? ORDER_STAGES[o.stage].label : o.stage}, ${durationWords(o.waitedMinutes)}`] as const);
      if (orders.length > LISTED) details.push(['And', `${String(orders.length - LISTED)} more`]);
      const message = await composeEmail({ key: 'order_sla_late', vars: { tradingName: store, many, escalated: level === 'escalated' ? 'yes' : '' }, actionUrl: url, details });
      for (const to1 of recipients) await this.email.send({ to: to1, ...message });
    } catch (error) {
      console.error('[orders.sla] mail not sent', { level, error });
    }
  }
}
