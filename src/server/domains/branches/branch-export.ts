import type { BranchRow } from '@/server/db/drizzle/schema';
import type { ExportTable } from '@/server/domains/reports/export/table';

/** The register as one table, a row for each branch. A branch with no pin leaves its place blank. */
export function branchTable(rows: readonly BranchRow[]): ExportTable {
  return {
    title: 'Branches',
    columns: [
      { label: 'Code', kind: 'text' },
      { label: 'Name', kind: 'text' },
      { label: 'State', kind: 'text' },
      { label: 'Head office', kind: 'text' },
      { label: 'Default', kind: 'text' },
      { label: 'Acts independently', kind: 'text' },
      { label: 'Latitude', kind: 'text' },
      { label: 'Longitude', kind: 'text' },
      { label: 'Place', kind: 'text' },
    ],
    rows: rows.map((b) => [
      b.code,
      b.name,
      b.isActive ? 'Open' : 'Closed',
      b.isHq ? 'Yes' : '',
      b.isDefault ? 'Yes' : '',
      b.actsIndependently ? 'Yes' : '',
      b.latitude === null ? '' : String(b.latitude),
      b.longitude === null ? '' : String(b.longitude),
      b.pinLabel ?? '',
    ]),
  };
}
