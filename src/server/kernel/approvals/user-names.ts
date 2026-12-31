import { inArray } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { users } from '@/server/db/drizzle/schema';
import { has, orElse } from '@/lib/values';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The names for some user ids in one query. Actor ids are free text (a job or script may not be a user), so only real user ids are looked up. */
export async function namesOfUsers(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((i): i is string => has(i) && UUID.test(i)))];
  if (unique.length === 0) return new Map();
  const rows = await drizzleDb.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, unique));
  return new Map(rows.map((r) => [r.id, orElse(r.name, r.email)]));
}
