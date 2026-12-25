import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const guard = vi.hoisted(() => ({ staff: vi.fn(), can: vi.fn() }));
vi.mock('@/server/domains/access-control/guard', () => ({ requireStaff: guard.staff, canPermission: guard.can }));
vi.mock('@/server/di/container', () => ({ getContainer: () => ({ db: {} }) }));

import { GET } from '../../../../app/api/admin/integration-audit/route';

const call = () => GET(new NextRequest('https://shop.example/api/admin/integration-audit'));

describe('the integration audit listing', () => {
  it('turns away a person who is not signed in', async () => {
    guard.staff.mockRejectedValueOnce(new Error('no session'));
    expect((await call()).status).toBe(401);
  });

  it('turns away signed-in staff who may not read the audit trail', async () => {
    guard.staff.mockResolvedValueOnce('u1');
    guard.can.mockResolvedValueOnce(false);
    const res = await call();
    expect(res.status).toBe(403);
    expect(guard.can).toHaveBeenCalledWith('audits:read');
  });
});
