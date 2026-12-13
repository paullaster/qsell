import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_repo from './repository';
import type * as mod_seed from './seed';

/**
 * Permissions added to the built-in roles after they were first made are given once, to roles that already existed, and never again: a
 * company that takes one away keeps it taken away.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === undefined || url === '')('grant steps for the built-in roles (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let repo: mod_repo.AccessControlRepository;
  let seed: typeof mod_seed;

  beforeAll(async () => {
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    const { AccessControlRepository } = await import('./repository');
    repo = new AccessControlRepository(db);
    seed = await import('./seed');
    await seed.seedAccessControl(repo);
  });
  afterAll(async () => {
    await seed.seedAccessControl(repo);
  });

  const has = async (roleKey: string, permission: string): Promise<'allow' | 'deny' | null> => {
    const [role] = await db.select().from(schema.roles).where(eq(schema.roles.key, roleKey)).limit(1);
    const [perm] = await db.select().from(schema.permissions).where(eq(schema.permissions.key, permission)).limit(1);
    if (role === undefined || perm === undefined) return null;
    const [row] = await db.select().from(schema.rolePermissions).where(and(eq(schema.rolePermissions.roleId, role.id), eq(schema.rolePermissions.permissionId, perm.id))).limit(1);
    return row?.effect ?? null;
  };
  const forget = async (roleKey: string, permission: string) => {
    const [role] = await db.select().from(schema.roles).where(eq(schema.roles.key, roleKey)).limit(1);
    const [perm] = await db.select().from(schema.permissions).where(eq(schema.permissions.key, permission)).limit(1);
    if (role !== undefined && perm !== undefined) await db.delete(schema.rolePermissions).where(and(eq(schema.rolePermissions.roleId, role.id), eq(schema.rolePermissions.permissionId, perm.id)));
  };

  it('gives an existing role the keys it was missing once, keeps what an admin took away, and leaves a deny alone', async () => {
    expect(await has('warehouse', 'stock:bins_move')).toBe('allow');
    // A company that had its roles before the bins keys existed: the step is forgotten and the keys are missing.
    await forget('admin', 'stock:bins_pick');
    await forget('manager', 'stock:bins_putaway');
    await db.delete(schema.accessGrantSteps).where(eq(schema.accessGrantSteps.stepKey, 'bins-lots-tasks-2026-12'));
    const [manager] = await db.select().from(schema.roles).where(eq(schema.roles.key, 'manager')).limit(1);
    const [lots] = await db.select().from(schema.permissions).where(eq(schema.permissions.key, 'stock:lots_hold')).limit(1);
    if (manager !== undefined && lots !== undefined) await db.update(schema.rolePermissions).set({ effect: 'deny' }).where(and(eq(schema.rolePermissions.roleId, manager.id), eq(schema.rolePermissions.permissionId, lots.id)));
    await seed.seedAccessControl(repo);
    expect(await has('admin', 'stock:bins_pick')).toBe('allow');
    if (manager !== undefined && (await has('manager', 'stock:lots_hold')) !== null) expect(await has('manager', 'stock:lots_hold')).toBe('deny');
    expect(await has('super_admin', 'stock:bins_pick')).toBe('allow');
    // Taken away afterwards, it is not given back on the next start.
    await forget('admin', 'stock:bins_pick');
    await seed.seedAccessControl(repo);
    expect(await has('admin', 'stock:bins_pick')).toBeNull();
    await seed.seedAccessControl(repo);
    expect(await has('admin', 'stock:bins_pick')).toBeNull();
    // Put back so later tests see the role as it ships.
    await db.delete(schema.accessGrantSteps).where(eq(schema.accessGrantSteps.stepKey, 'bins-lots-tasks-2026-12'));
    await seed.seedAccessControl(repo);
    expect(await has('admin', 'stock:bins_pick')).toBe('allow');
  });
});
