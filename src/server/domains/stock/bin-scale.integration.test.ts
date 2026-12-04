import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as BinActions from './bin-actions';

const { requirePermission } = vi.hoisted(() => ({ requirePermission: vi.fn() }));
vi.mock('@/server/domains/access-control/guard', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  requirePermission,
}));
vi.mock('@/server/domains/finance/action-runner', () => ({
  injectedDelay: () => Promise.resolve(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

/**
 * The gate of slice B-0: a layout of 10,000 bins is built in under 20 seconds, and the screens that read it stay quick.
 * Each timing is printed so a slow run can be compared with the last one.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

const GATE_MS = 20_000;
const QUICK_MS = 2_000;

describe.skipIf(!has(url))('a layout of 10,000 bins (database)', () => {
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let actions: typeof BinActions;
  let companyId: string;
  let location: string;
  let storage: string;
  const timings: [string, number][] = [];

  const timed = async <T>(
    label: string,
    fn: () => Promise<T>,
  ): Promise<{ result: T; ms: number }> => {
    const start = performance.now();
    const result = await fn();
    const ms = Math.round(performance.now() - start);
    timings.push([label, ms]);
    return { result, ms };
  };
  const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r as Extract<T, { ok: true }>;
  };

  /** Ten zones of ten aisles of ten racks of ten shelves, one line each. */
  const file = (() => {
    const lines = ['code,type,class,ranking,kg'];
    for (let z = 1; z <= 10; z += 1)
      for (let a = 1; a <= 10; a += 1)
        for (let r = 1; r <= 10; r += 1)
          for (let s = 1; s <= 10; s += 1)
            lines.push(
              `Z${String(z)}-${String(a).padStart(2, '0')}-${String(r)}-${String(s)},,ambient,50,100`,
            );
    return lines.join('\n');
  })();

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    actions = await import('./bin-actions');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Bin Scale Co');
    requirePermission.mockResolvedValue('user-1');
    location = (
      await c.stockLocations.create(companyId, {
        code: `SC${randomUUID().slice(0, 8)}`.toUpperCase(),
        name: 'Scale test place',
        kind: 'warehouse',
      })
    ).id;
    ok(await actions.saveBinSetupAction(location, { levels: ['Zone', 'Aisle', 'Rack', 'Shelf'] }));
    const types = ok(await actions.binTypesAction());
    storage = types.data.types.find((t) => t.isSystem && t.role === 'storage')?.id ?? '';
  }, 60_000);
  beforeEach(() => {
    requirePermission.mockReset().mockResolvedValue('user-1');
  });

  it('builds from a file in under 20 seconds', async () => {
    const { result, ms } = await timed('import 10,000 bins', async () =>
      ok(await actions.importBinsAction(location, { text: file, binTypeId: storage })),
    );
    expect(result.data).toMatchObject({ made: 10_000, alreadyThere: 0 });
    expect(ms).toBeLessThan(GATE_MS);
  }, 120_000);

  it('has every code once, with the containers above them', async () => {
    const top = ok(await actions.binsPageAction(location, {}));
    expect(top.data.totals).toMatchObject({ bins: 10_000, containers: 1_110 });
    expect(top.data.rows.filter((r) => !r.isSystem)).toHaveLength(10);
    expect(top.data.rows.find((r) => r.fullCode === 'Z1')).toMatchObject({
      childCount: 10,
      binCount: 1_000,
    });
  }, 60_000);

  it('answers a second import of the same file by changing nothing, quickly', async () => {
    const { result, ms } = await timed('import the same file again', async () =>
      ok(await actions.importBinsAction(location, { text: file, binTypeId: storage })),
    );
    expect(result.data).toMatchObject({ made: 0, alreadyThere: 10_000 });
    expect(ms).toBeLessThan(GATE_MS);
  }, 120_000);

  it('checks a file of 10,000 lines before making anything, quickly', async () => {
    const { result, ms } = await timed('preview 10,000 lines', async () =>
      ok(await actions.previewBinImportAction(location, file)),
    );
    expect(result.data).toMatchObject({ ok: true, bins: 10_000, containers: 0, already: 10_000 });
    expect(ms).toBeLessThan(GATE_MS);
  }, 120_000);

  it('keeps the screens quick: a level, a drill-down, a search and a page of the next level', async () => {
    const top = await timed('list the top level', async () =>
      ok(await actions.binsPageAction(location, {})),
    );
    const z3 = top.result.data.rows.find((r) => r.fullCode === 'Z3');
    const down = await timed('open one zone', async () =>
      ok(await actions.binsPageAction(location, { parentId: z3?.id })),
    );
    const search = await timed('search by code', async () =>
      ok(await actions.binsPageAction(location, { query: 'Z7-05-' })),
    );
    const firstPage = ok(await actions.binsPageAction(location, { query: 'Z' })).data;
    const more = await timed('page 2 of a search', async () =>
      ok(
        await actions.binsPageAction(location, {
          query: 'Z',
          cursor: firstPage.nextCursor,
        }),
      ),
    );
    expect(down.result.data.rows).toHaveLength(10);
    expect(search.result.data.rows.length).toBeGreaterThan(0);
    expect(more.result.data.rows.length).toBeGreaterThan(0);
    for (const t of [top.ms, down.ms, search.ms, more.ms]) expect(t).toBeLessThan(QUICK_MS);
  }, 60_000);

  it('keeps labels and the map quick for the most they return at once', async () => {
    const z1 = ok(await actions.binsPageAction(location, { query: 'Z' })).data.rows[0];
    const labels = await timed('600 labels', async () =>
      ok(await actions.binLabelsAction(location, {})),
    );
    const map = await timed('map of 600 bins', async () =>
      ok(await actions.binMapAction(location, {})),
    );
    expect(labels.result.data.labels).toHaveLength(600);
    expect(labels.result.data.more).toBe(true);
    expect(map.result.data.bins).toHaveLength(600);
    expect(z1).toBeDefined();
    expect(labels.ms).toBeLessThan(QUICK_MS);
    expect(map.ms).toBeLessThan(QUICK_MS);
  }, 60_000);

  it('renames and retires a zone of 1,000 bins in a few seconds, and brings it back', async () => {
    const z2 = ok(await actions.binsPageAction(location, {})).data.rows.find(
      (r) => r.fullCode === 'Z2',
    );
    const rename = await timed('rename a zone of 1,111 places', async () =>
      ok(await actions.renameBinAction(z2?.id, 'North')),
    );
    expect(rename.result.data.renamed).toBe(1_111);
    const retire = await timed('retire a zone of 1,111 places', async () =>
      ok(await actions.retireBinAction(z2?.id, 'Zone closed')),
    );
    expect(retire.result.data.retired).toBe(1_111);
    const back = await timed('bring a zone of 1,111 places back', async () =>
      ok(await actions.restoreBinAction(z2?.id)),
    );
    expect(back.result.data.restored).toBe(1_111);
    for (const t of [rename.ms, retire.ms, back.ms]) expect(t).toBeLessThan(10_000);
    expect(
      ok(await actions.binsPageAction(location, { query: 'North-05-3-' })).data.rows,
    ).toHaveLength(10);
  }, 120_000);

  it('builds 5,000 bins from a pattern in under 10 seconds', async () => {
    const wizard = (
      await c.stockLocations.create(companyId, {
        code: `SW${randomUUID().slice(0, 8)}`.toUpperCase(),
        name: 'Wizard scale place',
        kind: 'warehouse',
      })
    ).id;
    ok(await actions.saveBinSetupAction(wizard, { levels: ['Zone', 'Aisle', 'Shelf'] }));
    const { result, ms } = await timed('wizard 5,000 bins', async () =>
      ok(
        await actions.createBinLayoutAction(wizard, {
          patterns: ['A to E', '1 to 50', 'A to T'],
          binTypeId: storage,
        }),
      ),
    );
    expect(result.data).toMatchObject({ made: 5_000 });
    expect(ms).toBeLessThan(10_000);
  }, 120_000);

  it('prints the timings', () => {
    console.warn(
      `bin layout timings (ms): ${timings.map(([l, ms]) => `${l} ${String(ms)}`).join('; ')}`,
    );
    expect(timings.length).toBeGreaterThan(0);
  });
});
