import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { healthOf, type Health } from '@/lib/crm-health';
import { CrmError } from './contacts';
import { readSettings } from './settings';

export interface Customer360 {
  openCases: number;
  casesPastTime: number;
  openDeals: number;
  openDealValue: number;
  overdueActivities: number;
  openActivities: number;
  contacts: number;
  orders: number;
  lifetimeValue: number;
  lastOrderAt: string | null;
  lastTouchAt: string | null;
  lastScorePercent: number | null;
  health: Health;
}

const dateOf = (v: unknown): Date | null => {
  if (v instanceof Date) return v;
  return typeof v === 'string' ? new Date(v) : null;
};
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

/**
 * What a person looking at a customer wants to know first, from the customer's id only (rule 30), in one round trip: open work, what the
 * customer is worth, when we last heard from them, and how they are doing with the reasons.
 */
export async function customer360(db: DrizzleDb, companyId: string, customerId: string, today: string, now: Date = new Date()): Promise<Customer360> {
  const [exists] = (await db.execute(sql`SELECT 1 AS ok FROM customers WHERE id = ${customerId}::uuid AND company_id = ${companyId}::uuid`)) as unknown as { ok: number }[];
  if (exists === undefined) throw new CrmError('That customer could not be found.', 'NOT_FOUND');
  const [row] = (await db.execute(sql`
    SELECT
      (SELECT count(*)::int FROM crm_cases c WHERE c.company_id = ${companyId}::uuid AND c.customer_id = ${customerId}::uuid AND c.status NOT IN ('resolved', 'closed')) AS open_cases,
      (SELECT count(DISTINCT c.id)::int FROM crm_cases c JOIN crm_sla_clocks k ON k.case_id = c.id WHERE c.company_id = ${companyId}::uuid AND c.customer_id = ${customerId}::uuid AND c.status NOT IN ('resolved', 'closed') AND k.breached_at IS NOT NULL AND k.state <> 'met') AS cases_past_time,
      (SELECT count(*)::int FROM crm_opportunities o WHERE o.company_id = ${companyId}::uuid AND o.customer_id = ${customerId}::uuid AND o.status = 'open') AS open_deals,
      (SELECT coalesce(sum(o.expected_value), 0) FROM crm_opportunities o WHERE o.company_id = ${companyId}::uuid AND o.customer_id = ${customerId}::uuid AND o.status = 'open') AS open_deal_value,
      (SELECT count(*)::int FROM crm_activities a WHERE a.company_id = ${companyId}::uuid AND a.customer_id = ${customerId}::uuid AND a.status = 'open') AS open_activities,
      (SELECT count(*)::int FROM crm_activities a WHERE a.company_id = ${companyId}::uuid AND a.customer_id = ${customerId}::uuid AND a.status = 'open' AND a.due_on < ${today}::date) AS overdue_activities,
      (SELECT count(*)::int FROM crm_contacts ct WHERE ct.company_id = ${companyId}::uuid AND ct.customer_id = ${customerId}::uuid AND ct.is_active) AS contacts,
      (SELECT count(*)::int FROM orders o WHERE o.trade_customer_id = ${customerId}::uuid AND o.cancelled_at IS NULL AND o.failed_at IS NULL) AS orders,
      (SELECT coalesce(sum(o.total_amount), 0) FROM orders o WHERE o.trade_customer_id = ${customerId}::uuid AND o.cancelled_at IS NULL AND o.failed_at IS NULL) AS lifetime_value,
      (SELECT max(o.created_at) FROM orders o WHERE o.trade_customer_id = ${customerId}::uuid AND o.cancelled_at IS NULL AND o.failed_at IS NULL) AS last_order_at,
      (SELECT max(e.occurred_at) FROM crm_timeline_events e WHERE e.company_id = ${companyId}::uuid AND e.customer_id = ${customerId}::uuid) AS last_touch_at,
      (SELECT r.score_percent FROM crm_survey_responses r WHERE r.company_id = ${companyId}::uuid AND r.customer_id = ${customerId}::uuid AND r.respondent = 'customer' AND r.score_percent IS NOT NULL ORDER BY r.created_at DESC LIMIT 1) AS last_score,
      (SELECT t.alert_at_or_below_percent FROM crm_survey_responses r JOIN crm_survey_templates t ON t.id = r.template_id WHERE r.company_id = ${companyId}::uuid AND r.customer_id = ${customerId}::uuid AND r.respondent = 'customer' AND r.score_percent IS NOT NULL ORDER BY r.created_at DESC LIMIT 1) AS alert_at`)) as unknown as Record<string, unknown>[];
  if (row === undefined) throw new Error('The customer summary could not be read.');
  const settings = await readSettings(db, companyId);
  const lastOrder = dateOf(row.last_order_at);
  const lastTouch = dateOf(row.last_touch_at);
  const latest = [lastOrder, lastTouch].filter((d): d is Date => d !== null).sort((a, b) => b.getTime() - a.getTime())[0];
  const score = row.last_score === null ? null : num(row.last_score);
  const alertAt = row.alert_at === null ? null : num(row.alert_at);
  return {
    openCases: num(row.open_cases),
    casesPastTime: num(row.cases_past_time),
    openDeals: num(row.open_deals),
    openDealValue: num(row.open_deal_value),
    openActivities: num(row.open_activities),
    overdueActivities: num(row.overdue_activities),
    contacts: num(row.contacts),
    orders: num(row.orders),
    lifetimeValue: num(row.lifetime_value),
    lastOrderAt: lastOrder?.toISOString() ?? null,
    lastTouchAt: lastTouch?.toISOString() ?? null,
    lastScorePercent: score,
    health: healthOf({ openCases: num(row.open_cases), casesPastTime: num(row.cases_past_time), lowestRecentScore: score !== null && alertAt !== null && score <= alertAt, overdueActivities: num(row.overdue_activities), daysSinceLastTouch: latest === undefined ? null : Math.max(0, Math.floor((now.getTime() - latest.getTime()) / 86_400_000)), quietAfterDays: settings.quietCustomerDays }),
  };
}
