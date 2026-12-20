import { describe, expect, it } from 'vitest';
import { BuiltInPendingRegistry, type BuiltInPendingSource } from './built-in-pending';

const source = (kind: string, permission: string, since: string[]): BuiltInPendingSource => ({
  kind,
  label: `Kind ${kind}`,
  permission,
  list: () => Promise.resolve(since.map((s, i) => ({ id: `${kind}${String(i)}`, title: 't', amount: '1.00', currency: 'KES', requestedBy: null, requestedByName: null, since: s, href: '/x' }))),
});

describe('what waits for approval with no workflow', () => {
  it('lists every kind the person may approve, oldest first, each with its kind', async () => {
    const r = new BuiltInPendingRegistry().register(source('a', 'a:approve', ['2026-12-03T00:00:00Z'])).register(source('b', 'b:approve', ['2026-12-01T00:00:00Z', '2026-12-05T00:00:00Z']));
    const items = await r.list('c', () => Promise.resolve(true));
    expect(items.map((i) => i.id)).toEqual(['b0', 'a0', 'b1']);
    expect(items[0]).toMatchObject({ kind: 'b', kindLabel: 'Kind b' });
  });
  it('leaves out kinds the person has no right to approve', async () => {
    const r = new BuiltInPendingRegistry().register(source('a', 'a:approve', ['2026-12-03T00:00:00Z'])).register(source('b', 'b:approve', ['2026-12-01T00:00:00Z']));
    expect((await r.list('c', (p) => Promise.resolve(p === 'a:approve'))).map((i) => i.kind)).toEqual(['a']);
  });
  it('refuses two sources for one kind', () => {
    expect(() => new BuiltInPendingRegistry().register(source('a', 'x', [])).register(source('a', 'y', []))).toThrow(/already registered/);
  });
});
