import { describe, expect, it } from 'vitest';
import { buildBinTemplateCsv, parseBinImport, MAX_BIN_IMPORT_ROWS } from './bins-import';

const ctx = {
  levelCount: 3,
  separator: '-',
  typeCodes: new Set(['STORAGE', 'PICK', 'COLD_STORE']),
};
const parse = (text: string, over: Partial<typeof ctx> = {}) =>
  parseBinImport(text, { ...ctx, ...over });
const bins = (text: string, over: Partial<typeof ctx> = {}) => {
  const r = parse(text, over);
  if (!r.ok) throw new Error(r.problems.map((p) => `${String(p.line)}: ${p.message}`).join('; '));
  return r.bins;
};
const problems = (text: string, over: Partial<typeof ctx> = {}) => {
  const r = parse(text, over);
  if (r.ok) throw new Error('expected problems');
  return r.problems.map((p) => `${String(p.line)}: ${p.message}`);
};

describe('parseBinImport', () => {
  it('reads codes with only the code column', () => {
    const r = bins('code\nA-01-1\nA-01-2\n');
    expect(r.map((b) => b.fullCode)).toEqual(['A-01-1', 'A-01-2']);
    expect(r[0]).toMatchObject({
      path: 'A/01/1',
      typeCode: null,
      line: 2,
      settings: { storageClass: 'ambient', ranking: 50 },
    });
  });

  it('reads every column, in any order, with the header in any case, and a byte-order mark', () => {
    const r = bins('﻿Ranking,Code,Type,Storage class,kg,positions\n80,B-1,pick,Chilled,250,2\n');
    expect(r[0]).toMatchObject({
      fullCode: 'B-1',
      typeCode: 'PICK',
      settings: {
        storageClass: 'chilled',
        ranking: 80,
        capacityWeightKg: 250,
        capacityPositions: 2,
      },
    });
  });

  it('accepts the words people write for a storage class', () => {
    expect(
      bins('code,class\nA,Secure cage\nB,hazardous\n').map((b) => b.settings.storageClass),
    ).toEqual(['secure', 'hazard']);
  });

  it('uses the separator of the location and keeps leading zeros', () => {
    expect(bins('code\nDRY.03.B\n', { separator: '.' })[0]?.segments).toEqual(['DRY', '03', 'B']);
  });

  it('reads quoted values and CRLF line ends', () => {
    expect(bins('code,type\r\n"A-1","STORAGE"\r\n').map((b) => b.fullCode)).toEqual(['A-1']);
  });

  it('names the line of each problem', () => {
    const p = problems(
      'code,type,ranking\nA-1,NOPE,50\nA-2,STORAGE,200\n,STORAGE,\nA-1-1-1,STORAGE,\nA/2,STORAGE,\n',
    );
    expect(p).toHaveLength(5);
    expect(p[0]).toMatch(/^2: .*no bin type with the code NOPE/);
    expect(p[1]).toMatch(/^3: .*1 to 100/);
    expect(p[2]).toMatch(/^4: The code is empty/);
    expect(p[3]).toMatch(/^5: .*4 parts, and this location has 3 levels/);
    expect(p[4]).toMatch(/^6: .*cannot be part of a bin code/);
  });

  it('refuses a code listed twice, whatever the case, and says where the other is', () => {
    expect(problems('code\nA-1\na-1\n')).toEqual([
      expect.stringMatching(/^3: a-1 is also on line 2/),
    ]);
  });

  it('refuses a bin that is the start of another bin', () => {
    expect(problems('code\nA-1\nA-1-1\n')).toEqual([
      expect.stringMatching(/^3: A-1-1 is inside A-1/),
    ]);
  });

  it('refuses the reserved code', () => {
    expect(problems('code\nUNASSIGNED\n')[0]).toMatch(/cannot be part/);
  });

  it('refuses a missing code column, an unknown column, a repeated column, no rows, and an empty file', () => {
    expect(problems('type\nSTORAGE\n')[0]).toMatch(/no column called code/);
    expect(problems('code,colour\nA,red\n')[0]).toMatch(/"colour" is not one of/);
    expect(problems('code,code\nA,B\n')[0]).toMatch(/appears twice/);
    expect(problems('code\n')[0]).toMatch(/no bins/);
    expect(problems('')[0]).toMatch(/empty/);
  });

  it('refuses a line with more values than columns, and a quote that is never closed', () => {
    expect(problems('code\nA-1,extra\n')[0]).toMatch(/more values/);
    expect(problems('code\n"A-1\n')[0]).toMatch(/never closed/);
  });

  it('does not run spreadsheet formulas in as codes', () => {
    expect(problems("code\n=cmd|' /C calc'!A0\n")[0]).toMatch(/cannot be part/);
  });

  it('lists at most 25 problems and counts the rest', () => {
    const text = `code\n${Array.from({ length: 40 }, () => 'bad code').join('\n')}\n`;
    const r = parse(text);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.problems).toHaveLength(25);
      expect(r.problemCount).toBe(40);
    }
  });

  it('refuses more bins than one import takes', () => {
    const rows = Array.from({ length: MAX_BIN_IMPORT_ROWS + 1 }, (_, i) => `A-${String(i)}`).join(
      '\n',
    );
    expect(problems(`code\n${rows}\n`)[0]).toMatch(/at most 20000/);
  });

  it('gives a template of the header line only', () => {
    expect(buildBinTemplateCsv().replace('﻿', '').trim()).toBe(
      'code,type,class,ranking,units,kg,m3,positions',
    );
  });
});
