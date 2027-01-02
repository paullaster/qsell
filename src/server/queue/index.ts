import 'dotenv/config';
import { run, type Task, type TaskList } from 'graphile-worker';
import { getContainer } from '@/server/di/container';
import { tasks } from './tasks';
import { getWorkerUtils } from './worker';

/** Start the background worker (call from a dedicated process or Next.js serverless). */
export async function startWorker(): Promise<void> {
  // Before each job the worker reads the company row, which brings its business time zone up to date: a change made in Settings (by the
  // web process) reaches the worker at its next job, so a day, a quiet hour or a posting date is never worked out in the old zone.
  const taskList: TaskList = Object.fromEntries(
    Object.entries(tasks as TaskList).map(([name, task]): [string, Task] => {
      const work: Task | undefined = typeof task === 'function' ? task : undefined;
      if (work === undefined) throw new Error(`The task ${name} is not a function.`);
      return [
        name,
        async (payload, helpers) => {
          await getContainer().companySettings.ensureSeeded().catch((error: unknown) => helpers.logger.error(`Business time zone: ${String(error)}`));
          return await work(payload, helpers);
        },
      ];
    }),
  );

  await releaseImportLocksFromDeadWorkers();

  const runner = await run({
    connectionString: process.env.DATABASE_URL,
    taskList,
    concurrency: Math.max(1, Number(process.env.WORKER_CONCURRENCY ?? 5)),
    pollInterval: Math.max(250, Number(process.env.WORKER_POLL_INTERVAL ?? 1000)),
    // Daily, off the hour to avoid the top-of-hour cron pile-up (UTC).
    crontab: [
      '17 3 * * * purge-auth-tokens',
      '27 3 * * * purge-product-imports',
      '37 3 * * * purge-media',
      // Orders that existed before the order timeline get theirs rebuilt, a few at a time, until none are left.
      '*/5 * * * * order-stage-backfill',
      '47 4 * * * purge-checkout-attempts',
      // Orders that waited longer than their stage's target: recorded once, mailed, escalated.
      '*/5 * * * * order-sla-sweep',
      // Service times of customer cases: warned, up and escalated, each recorded once.
      '* * * * * crm-sla-sweep',
      // Campaign messages, a batch a minute at the company's own pace.
      '* * * * * crm-campaign-send',
      // Stock per location, while its shadow is on: bring old stock across a slice at a time, and prove the two ledgers agree.
      '* * * * * stock-backfill',
      '7 5 * * * stock-shadow-check',
      // Bins: batches past their date leave what can be sold, and the bin ledgers are proved against the location ledgers.
      '12 0 * * * bin-expiry-sweep',
      '*/5 * * * * bin-put-away-sweep',
      '*/10 * * * * bin-replenish-scan',
      '30 4 * * * bin-count-schedule',
      '17 5 * * * bin-integrity-check',
      '* * * * * stock-reservation-expiry',
      '*/15 * * * * shop-cart-reminder-sweep',
      '47 3 * * * expire-loyalty-points',
      // Sales reach the ledger within a minute; failures retry with a growing delay.
      '* * * * * finance-post-sales',
      '* * * * * delivery-cost-post',
      // Deliveries promised a window that is at risk or late are raised once each, for the dispatcher and then the supervisor.
      '* * * * * delivery-sla-scan',
      '* * * * * courier-sync',
      '* * * * * finance-post-inventory',
      '7 3 * * * finance-ensure-partitions',
      '13 3 * * * kernel-ensure-partitions',
      // Events written with a change are handed to their readers, a fair share for each company.
      '* * * * * kernel-outbox-dispatch',
      '12 4 * * * wallet-expiry',
      '20 * * * * fx-reverse-revaluations',
      '40 * * * * currency-sync-rates',
      '32 4 * * * expire-gift-cards',
      '57 3 * * * finance-integrity-check',
      '2 4 * * * reseal-provider-credentials',
      // Approvals are time-sensitive, so this one runs every five minutes.
      '*/5 * * * * sweep-overdue-approvals',
      // Payments: pick up anything a lost job left half done, and compare with what Safaricom has received.
      '* * * * * provider-sweep',
      '30 1 * * * advance-amortise',
      // Customers are told as their delivery moves; a mail that could not be sent is tried again.
      '* * * * * delivery-messages-sweep',
      // Stock held until a staff document is paid leaves the shelf once it is; one issued with its document, once approved.
      '* * * * * stock-release-sweep',
      '*/5 * * * * shift-difference-sweep',
      '*/10 * * * * provider-pull-sweep',
      // Vendors: documents past their date, and bank changes whose cool-off has passed.
      '22 5 * * * vendor-document-expiry',
      '41 * * * * vendor-bank-promote',
      // Requests for quotation: close at the deadline and remind (48 h, 4 h); every five minutes so a deadline is honoured closely.
      '*/5 * * * * rfq-deadlines',
      // The vendor ledger against the books, every night.
      '17 3 * * * payables-check',
      // What is owed in other currencies, revalued the day before, is undone.
      '5 0 * * * payables-fx-reverse',
    ].join('\n'),
  });

  // Graceful shutdown
  const shutdown = () => {
    void runner.stop().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

/**
 * A worker killed mid-job (OOM, SIGKILL) leaves its job locked, and Graphile only
 * reclaims such locks after 4 hours — a product import would stall that long.
 * Production runs one worker service, so any import lock that exists while a
 * new process starts belongs to a dead one. Imports are resumable and
 * row-idempotent, so releasing a lock can never create duplicates.
 */
async function releaseImportLocksFromDeadWorkers(): Promise<void> {
  const utils = await getWorkerUtils();
  await utils.migrate();
  const workerIds = await utils.withPgClient(async (client) => {
    const { rows } = await client.query<{ locked_by: string }>(
      `select distinct locked_by from graphile_worker.jobs
       where task_identifier = 'process-product-import' and locked_by is not null`,
    );
    return rows.map((row) => row.locked_by);
  });
  if (workerIds.length > 0) {
    await utils.forceUnlockWorkers(workerIds);
    console.warn(`[worker] released product-import locks held by stopped workers: ${workerIds.join(', ')}`);
  }
}

/** Helper to run worker as a standalone script. */
if (require.main === module) {
  startWorker().catch((err: unknown) => {
    console.error('Worker failed:', err);
    process.exit(1);
  });
}
