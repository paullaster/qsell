import { describe, expect, it } from 'vitest';
import { IMPORT_MAX_ROWS, inChunks, parseLineRows } from './line-import';

describe('parseLineRows', () => {
  it('reads tabs, commas and semicolons, and defaults the quantity to one', () => {
    const r = parseLineRows('A1\t5\t10.50\nB2,3\nC3;;;kg\nD4');
    expect(r.rows.map((x) => [x.code, x.quantity, x.price, x.unit])).toEqual([['A1', '5', '10.50', ''], ['B2', '3', '', ''], ['C3', '1', '', 'kg'], ['D4', '1', '', '']]);
    expect(r.problems).toEqual([]);
  });
  it('skips a header row and blank lines but keeps the row numbers of what follows', () => {
    const r = parseLineRows('code,quantity,price\n\nA1,2\nB2,x');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.row).toBe(3);
    expect(r.problems).toEqual([{ row: 4, text: 'B2,x', message: expect.stringContaining('quantity') }]);
  });
  it('names a row with no code, a quantity of zero or a price that is not an amount', () => {
    const r = parseLineRows(',5\nA1,0\nB2,1,abc');
    expect(r.rows).toEqual([]);
    expect(r.problems.map((p) => p.row)).toEqual([1, 2, 3]);
  });
  it('takes thousands separators in numbers and quotes around codes', () => {
    expect(parseLineRows('"A1"\t1,000\t1,250.50').rows[0]).toMatchObject({ code: 'A1', quantity: '1000', price: '1250.50' });
  });
  it('stops at the most rows and says it was cut', () => {
    const text = Array.from({ length: IMPORT_MAX_ROWS + 5 }, (_, n) => `C${String(n)},1`).join('\n');
    const r = parseLineRows(text);
    expect(r.rows).toHaveLength(IMPORT_MAX_ROWS);
    expect(r.cut).toBe(true);
  });
  it('cuts rows into chunks', () => expect(inChunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]));
});
