import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';

export interface Period {
  from: string;
  to: string;
}

export interface CrmReport {
  period: Period;
  leads: { created: number; converted: number; disqualified: number; bySource: { name: string; created: number; converted: number }[] };
  deals: { opened: number; won: number; lost: number; wonValue: number; lostValue: number; openValue: number; openCount: number; byStage: { name: string; count: number; value: number }[] };
  cases: { opened: number; resolved: number; openNow: number; hoursToResolve: number | null; byType: { name: string; opened: number }[]; pastTime: number };
  messages: { received: number; sent: number };
  campaigns: { launched: number; sent: number; failed: number; skipped: number };
  activities: { done: number; overdue: number };
  surveys: { answered: number; averagePercent: number | null };
}

const n = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const all = async (db: DrizzleDb, q: ReturnType<typeof sql>) => (await db.execute(q)) as unknown as Record<string, unknown>[];

/**
 * What the CRM did in a period of days (from the start of the first to the end of the last, in the business time zone, passed in as instants).
 * Every figure is a count or a sum read in the database; nothing is counted by drawing rows.
 */
export async function crmReport(db: DrizzleDb, companyId: string, period: Period, start: Date, end: Date, today: string): Promise<CrmReport> {
  const co = sql`${companyId}::uuid`;
  const s = start.toISOString();
  const e = end.toISOString();
  const [leads, bySource, deals, byStage, cases, byType, messages, campaigns, activities, surveys] = await Promise.all([
    all(db, sql`SELECT count(*)::int AS created, count(*) FILTER (WHERE status = 'converted')::int AS converted, count(*) FILTER (WHERE status = 'disqualified')::int AS disqualified FROM crm_leads WHERE company_id = ${co} AND created_at >= ${s}::timestamptz AND created_at < ${e}::timestamptz`),
    all(db, sql`SELECT coalesce(s.name, 'No source') AS name, count(*)::int AS created, count(*) FILTER (WHERE l.status = 'converted')::int AS converted FROM crm_leads l LEFT JOIN crm_lead_sources s ON s.id = l.source_id WHERE l.company_id = ${co} AND l.created_at >= ${s}::timestamptz AND l.created_at < ${e}::timestamptz GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 50`),
    all(db, sql`SELECT
      count(*) FILTER (WHERE created_at >= ${s}::timestamptz AND created_at < ${e}::timestamptz)::int AS opened,
      count(*) FILTER (WHERE status = 'won' AND closed_at >= ${s}::timestamptz AND closed_at < ${e}::timestamptz)::int AS won,
      count(*) FILTER (WHERE status = 'lost' AND closed_at >= ${s}::timestamptz AND closed_at < ${e}::timestamptz)::int AS lost,
      coalesce(sum(expected_value) FILTER (WHERE status = 'won' AND closed_at >= ${s}::timestamptz AND closed_at < ${e}::timestamptz), 0) AS won_value,
      coalesce(sum(expected_value) FILTER (WHERE status = 'lost' AND closed_at >= ${s}::timestamptz AND closed_at < ${e}::timestamptz), 0) AS lost_value,
      coalesce(sum(expected_value) FILTER (WHERE status = 'open'), 0) AS open_value,
      count(*) FILTER (WHERE status = 'open')::int AS open_count
      FROM crm_opportunities WHERE company_id = ${co}`),
    all(db, sql`SELECT st.name, count(*)::int AS count, coalesce(sum(o.expected_value), 0) AS value FROM crm_opportunities o JOIN crm_stages st ON st.id = o.stage_id WHERE o.company_id = ${co} AND o.status = 'open' GROUP BY st.id, st.name, st.position ORDER BY st.position LIMIT 50`),
    all(db, sql`SELECT
      count(*) FILTER (WHERE created_at >= ${s}::timestamptz AND created_at < ${e}::timestamptz)::int AS opened,
      count(*) FILTER (WHERE resolved_at >= ${s}::timestamptz AND resolved_at < ${e}::timestamptz)::int AS resolved,
      count(*) FILTER (WHERE status NOT IN ('resolved', 'closed'))::int AS open_now,
      avg(extract(epoch FROM (resolved_at - created_at)) / 3600) FILTER (WHERE resolved_at >= ${s}::timestamptz AND resolved_at < ${e}::timestamptz) AS hours,
      (SELECT count(DISTINCT c2.id)::int FROM crm_cases c2 JOIN crm_sla_clocks k ON k.case_id = c2.id WHERE c2.company_id = ${co} AND k.breached_at >= ${s}::timestamptz AND k.breached_at < ${e}::timestamptz) AS past_time
      FROM crm_cases WHERE company_id = ${co}`),
    all(db, sql`SELECT t.name, count(*)::int AS opened FROM crm_cases c JOIN crm_case_types t ON t.id = c.type_id WHERE c.company_id = ${co} AND c.created_at >= ${s}::timestamptz AND c.created_at < ${e}::timestamptz GROUP BY t.id, t.name ORDER BY 2 DESC, 1 LIMIT 50`),
    all(db, sql`SELECT count(*) FILTER (WHERE direction = 'in')::int AS received, count(*) FILTER (WHERE direction = 'out')::int AS sent FROM crm_messages WHERE company_id = ${co} AND created_at >= ${s}::timestamptz AND created_at < ${e}::timestamptz`),
    all(db, sql`SELECT (SELECT count(*)::int FROM crm_campaigns WHERE company_id = ${co} AND launched_at >= ${s}::timestamptz AND launched_at < ${e}::timestamptz) AS launched,
      count(*) FILTER (WHERE x.status = 'sent')::int AS sent, count(*) FILTER (WHERE x.status = 'failed')::int AS failed, count(*) FILTER (WHERE x.status = 'skipped')::int AS skipped
      FROM crm_campaign_sends x WHERE x.company_id = ${co} AND x.sent_at >= ${s}::timestamptz AND x.sent_at < ${e}::timestamptz OR (x.company_id = ${co} AND x.status IN ('failed', 'skipped') AND x.campaign_id IN (SELECT id FROM crm_campaigns WHERE company_id = ${co} AND launched_at >= ${s}::timestamptz AND launched_at < ${e}::timestamptz))`),
    all(db, sql`SELECT count(*) FILTER (WHERE status = 'done' AND done_at >= ${s}::timestamptz AND done_at < ${e}::timestamptz)::int AS done, count(*) FILTER (WHERE status = 'open' AND due_on < ${today}::date)::int AS overdue FROM crm_activities WHERE company_id = ${co}`),
    all(db, sql`SELECT count(*)::int AS answered, avg(score_percent) AS average FROM crm_survey_responses WHERE company_id = ${co} AND respondent = 'customer' AND created_at >= ${s}::timestamptz AND created_at < ${e}::timestamptz`),
  ]);
  const l = leads[0] ?? {};
  const d = deals[0] ?? {};
  const c = cases[0] ?? {};
  const m = messages[0] ?? {};
  const k = campaigns[0] ?? {};
  const a = activities[0] ?? {};
  const v = surveys[0] ?? {};
  return {
    period,
    leads: { created: n(l.created), converted: n(l.converted), disqualified: n(l.disqualified), bySource: bySource.map((r) => ({ name: String(r.name), created: n(r.created), converted: n(r.converted) })) },
    deals: { opened: n(d.opened), won: n(d.won), lost: n(d.lost), wonValue: n(d.won_value), lostValue: n(d.lost_value), openValue: n(d.open_value), openCount: n(d.open_count), byStage: byStage.map((r) => ({ name: String(r.name), count: n(r.count), value: n(r.value) })) },
    cases: { opened: n(c.opened), resolved: n(c.resolved), openNow: n(c.open_now), hoursToResolve: c.hours === null || c.hours === undefined ? null : Math.round(n(c.hours) * 10) / 10, byType: byType.map((r) => ({ name: String(r.name), opened: n(r.opened) })), pastTime: n(c.past_time) },
    messages: { received: n(m.received), sent: n(m.sent) },
    campaigns: { launched: n(k.launched), sent: n(k.sent), failed: n(k.failed), skipped: n(k.skipped) },
    activities: { done: n(a.done), overdue: n(a.overdue) },
    surveys: { answered: n(v.answered), averagePercent: v.average === null || v.average === undefined ? null : Math.round(n(v.average)) },
  };
}
