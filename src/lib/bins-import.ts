import { CsvParseError, UTF8_BOM, parseCsv, toCsv, unguardFormula } from '@/lib/csv';
import { checkBinSettings, composePath, isSegment, type CheckedBinSettings } from '@/lib/bins';

/** The columns of a bin import file, in the order of the template. Only `code` is required. */
export const BIN_IMPORT_HEADERS = [
  'code',
  'type',
  'class',
  'ranking',
  'units',
  'kg',
  'm3',
  'positions',
] as const;
type Header = (typeof BIN_IMPORT_HEADERS)[number];

export const MAX_BIN_IMPORT_BYTES = 2_000_000;
export const MAX_BIN_IMPORT_ROWS = 20_000;
/** How many problems are listed; the rest are counted. */
export const MAX_SHOWN_PROBLEMS = 25;

export interface ImportBin {
  line: number;
  segments: string[];
  fullCode: string;
  path: string;
  /** Upper-case code of the bin type, or null for the type chosen when the file is applied. */
  typeCode: string | null;
  settings: CheckedBinSettings;
}

export interface ImportProblem {
  line: number;
  message: string;
}

export interface ImportContext {
  /** How many levels the location names; a code may have this many parts at most. */
  levelCount: number;
  separator: string;
  /** Upper-case codes of the bin types that can be used. */
  typeCodes: ReadonlySet<string>;
}

export type ParsedBinImport =
  { ok: true; bins: ImportBin[] } | { ok: false; problems: ImportProblem[]; problemCount: number };

/** Other ways a person may write a storage class in the file; the codes themselves (ambient, chilled, ...) also work. */
const STORAGE_CLASS_ALIASES: Record<string, string> = {
  'secure cage': 'secure',
  cage: 'secure',
  hazardous: 'hazard',
};

/** The empty file people fill in: the header line only. */
export function buildBinTemplateCsv(): string {
  return UTF8_BOM + toCsv([[...BIN_IMPORT_HEADERS]]);
}

const HEADER_WORDS: Record<string, Header> = {
  code: 'code',
  type: 'type',
  class: 'class',
  'storage class': 'class',
  ranking: 'ranking',
  units: 'units',
  kg: 'kg',
  m3: 'm3',
  positions: 'positions',
};

/**
 * Reads a file of bins, one per line, and says what is wrong with it in words that name the line. Nothing is stored. A code is the
 * parts of the place joined by the location's separator, for example A-03-2-B; the containers above a bin are made with it.
 */
export function parseBinImport(input: string, ctx: ImportContext): ParsedBinImport {
  const problems: ImportProblem[] = [];
  const problem = (line: number, message: string) => {
    problems.push({ line, message });
  };
  const fail = (): ParsedBinImport => ({
    ok: false,
    problems: [...problems].sort((a, b) => a.line - b.line).slice(0, MAX_SHOWN_PROBLEMS),
    problemCount: problems.length,
  });

  const text = input.startsWith(UTF8_BOM) ? input.slice(UTF8_BOM.length) : input;
  let records;
  try {
    records = parseCsv(text);
  } catch (error) {
    if (error instanceof CsvParseError) {
      problem(error.line, error.message);
      return fail();
    }
    throw error;
  }
  const [head, ...rows] = records;
  if (head === undefined) {
    problem(
      1,
      'The file is empty. Start from the template, which has the column names in its first line.',
    );
    return fail();
  }
  const columns: (Header | null)[] = head.fields.map(
    (h) => HEADER_WORDS[h.trim().toLowerCase()] ?? null,
  );
  head.fields.forEach((h, i) => {
    if (columns[i] === null)
      problem(
        head.line,
        `The column "${h.trim()}" is not one of: ${BIN_IMPORT_HEADERS.join(', ')}.`,
      );
  });
  const seen = new Set<Header>();
  for (const c of columns) {
    if (c === null) continue;
    if (seen.has(c)) problem(head.line, `The column ${c} appears twice.`);
    seen.add(c);
  }
  if (!seen.has('code')) problem(head.line, 'There is no column called code.');
  if (problems.length > 0) return fail();
  if (rows.length === 0) {
    problem(head.line, 'The file has the column names but no bins.');
    return fail();
  }
  if (rows.length > MAX_BIN_IMPORT_ROWS) {
    problem(
      head.line,
      `The file has ${String(rows.length)} bins. One import takes at most ${String(MAX_BIN_IMPORT_ROWS)}; split the file.`,
    );
    return fail();
  }

  const bins: ImportBin[] = [];
  const lineOfPath = new Map<string, number>();
  for (const row of rows) {
    const value = (name: Header): string => {
      const at = columns.indexOf(name);
      return at === -1 ? '' : unguardFormula((row.fields[at] ?? '').trim());
    };
    if (row.fields.length > columns.length) {
      problem(row.line, 'This line has more values than the file has columns.');
      continue;
    }
    const code = value('code');
    if (code === '') {
      problem(row.line, 'The code is empty.');
      continue;
    }
    const segments = code.split(ctx.separator);
    if (segments.length > ctx.levelCount) {
      problem(
        row.line,
        `${code} has ${String(segments.length)} parts, and this location has ${String(ctx.levelCount)} level${ctx.levelCount === 1 ? '' : 's'}.`,
      );
      continue;
    }
    const badPart = segments.find((s) => !isSegment(s));
    if (badPart !== undefined) {
      problem(
        row.line,
        `${code}: "${badPart}" cannot be part of a bin code. Use up to 12 letters, digits or underscores, joined by ${ctx.separator}.`,
      );
      continue;
    }
    const typeRaw = value('type').toUpperCase();
    if (typeRaw !== '' && !ctx.typeCodes.has(typeRaw)) {
      problem(row.line, `${code}: there is no bin type with the code ${typeRaw}.`);
      continue;
    }
    const checked = checkBinSettings({
      storageClass:
        STORAGE_CLASS_ALIASES[value('class').toLowerCase()] ?? value('class').toLowerCase(),
      ranking: value('ranking'),
      capacityUnits: value('units'),
      capacityWeightKg: value('kg'),
      capacityVolumeM3: value('m3'),
      capacityPositions: value('positions'),
    });
    if (!checked.ok) {
      problem(row.line, `${code}: ${checked.error}`);
      continue;
    }
    const path = composePath(segments);
    const key = path.toLowerCase();
    const earlier = lineOfPath.get(key);
    if (earlier !== undefined) {
      problem(row.line, `${code} is also on line ${String(earlier)}.`);
      continue;
    }
    lineOfPath.set(key, row.line);
    bins.push({
      line: row.line,
      segments,
      fullCode: segments.join(ctx.separator),
      path,
      typeCode: typeRaw === '' ? null : typeRaw,
      settings: checked.settings,
    });
  }

  // A bin holds stock, so nothing can sit under it: a code that is the start of another code is a mistake in the file.
  const paths = new Set(bins.map((b) => b.path.toLowerCase()));
  for (const bin of bins) {
    const parts = bin.path.toLowerCase().split('/');
    for (let n = 1; n < parts.length; n += 1) {
      if (paths.has(parts.slice(0, n).join('/'))) {
        problem(
          bin.line,
          `${bin.fullCode} is inside ${bin.segments.slice(0, n).join(ctx.separator)}, which is also listed as a bin. A bin cannot contain other places.`,
        );
        break;
      }
    }
  }
  return problems.length > 0 ? fail() : { ok: true, bins };
}
