import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LISTS_NOT_YET_ON_DATALIST } from './pending';

const ROOT = path.resolve(__dirname, '../../../..');
const SKIP_DIRS = ['src/components/ui/', 'src/components/store/'];
const NOT_LISTS = /(Form|Worker|ListControls|TemplatesRoute)[A-Za-z]*\.tsx$/;
const LISTY = /(List|Queue|Register|Browse|Table)[A-Za-z]*\.tsx$/;

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

const files = walk(path.join(ROOT, 'src/components'))
  .map((f) => path.relative(ROOT, f).split(path.sep).join('/'))
  .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx') && !SKIP_DIRS.some((d) => f.startsWith(d)) && !NOT_LISTS.test(f));
const source = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const isList = (f: string) => LISTY.test(f) || source(f).includes('usePagedList');
const usesDataList = (f: string) => source(f).includes('data-list/DataList');

describe('every list is the shared list (rule 22)', () => {
  it('has no list screen built another way unless it is named, with a reason to move it, on the pending list', () => {
    const stray = files.filter((f) => isList(f) && !usesDataList(f) && !LISTS_NOT_YET_ON_DATALIST.includes(f));
    expect(stray, `These list screens draw their own list. Build them on DataList (src/components/ui/data-list):\n${stray.join('\n')}`).toEqual([]);
  });

  it('keeps the pending list honest: every name is a file that exists and has not been moved yet', () => {
    const gone = LISTS_NOT_YET_ON_DATALIST.filter((f) => !fs.existsSync(path.join(ROOT, f)));
    const moved = LISTS_NOT_YET_ON_DATALIST.filter((f) => fs.existsSync(path.join(ROOT, f)) && usesDataList(f));
    expect(gone, `Taken away: remove from the pending list\n${gone.join('\n')}`).toEqual([]);
    expect(moved, `Moved onto DataList: remove from the pending list\n${moved.join('\n')}`).toEqual([]);
  });
});
