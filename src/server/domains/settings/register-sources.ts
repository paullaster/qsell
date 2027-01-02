import type { PermissionKey } from '@/server/domains/access-control/guard';
import { acceptFilters, staticSource, type LookupSource } from '@/server/domains/lookups/runner';
import type { RegisterSpec } from '@/lib/list-register';

/** The pickers a register's filter panel uses: its sorts, its states and its one extra way to narrow. Keys are `<name>-sorts`, `-states`, `-kinds`. */
export function registerSources(name: string, permission: PermissionKey, spec: RegisterSpec): LookupSource[] {
  const one = (part: 'sorts' | 'states' | 'kinds') =>
    staticSource({
      key: `${name}-${part}`,
      permission,
      items: ({ filters }) => {
        acceptFilters(filters, {});
        return Object.entries(spec[part]).map(([id, label]) => ({ id, label, description: null }));
      },
    });
  return [one('sorts'), one('states'), one('kinds')];
}
