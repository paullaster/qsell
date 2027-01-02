import type { DimensionRow, DimensionValueRow } from '@/server/db/drizzle/schema';
import type { ExportTable } from '@/server/domains/reports/export/table';

export function dimensionTable(rows: readonly DimensionRow[]): ExportTable {
  return {
    title: 'Dimensions',
    columns: [
      { label: 'Code', kind: 'text' },
      { label: 'Name', kind: 'text' },
      { label: 'Number', kind: 'text' },
      { label: 'State', kind: 'text' },
      { label: 'Default', kind: 'text' },
      { label: 'Global', kind: 'text' },
      { label: 'Shortcut', kind: 'text' },
      { label: 'Description', kind: 'text' },
    ],
    rows: rows.map((d) => [d.code, d.name, d.dimensionNo === null ? '' : String(d.dimensionNo), d.isActive ? 'In use' : 'Switched off', d.isDefault ? 'Yes' : '', d.isGlobal ? 'Yes' : '', d.isShortcut ? 'Yes' : '', d.description ?? '']),
  };
}

export function valueTable(rows: readonly DimensionValueRow[], dimensionCode: string): ExportTable {
  return {
    title: `${dimensionCode} values`,
    columns: [
      { label: 'Code', kind: 'text' },
      { label: 'Name', kind: 'text' },
      { label: 'State', kind: 'text' },
      { label: 'Blocked', kind: 'text' },
      { label: 'Description', kind: 'text' },
    ],
    rows: rows.map((v) => [v.code, v.name, v.isActive ? 'In use' : 'Switched off', v.blocked ? 'Yes' : '', v.description ?? '']),
  };
}
