/** What a person can ask of the list of their own approval requests, read from a request that is never trusted. Pure: the screen, the server and the files read it the same way. */

export const MY_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  largest: 'Largest amount first',
  smallest: 'Smallest amount first',
} as const;
export type MySort = keyof typeof MY_SORTS;
export const isMySort = (v: unknown): v is MySort => typeof v === 'string' && Object.hasOwn(MY_SORTS, v);

/** The states a request can be listed in. A withdrawn or reopened request has put the document back with its writer, so it is not listed. */
export const MY_STATUSES = ['pending', 'rejected', 'approved'] as const;
export type MyStatus = (typeof MY_STATUSES)[number];
export const isMyStatus = (v: unknown): v is MyStatus => MY_STATUSES.some((s) => s === v);

export interface MyFilter {
  query: string;
  status: '' | MyStatus;
  sort: MySort;
}

export const EMPTY_MY_FILTER: MyFilter = { query: '', status: '', sort: 'newest' };

export function readMyFilter(raw: unknown): MyFilter {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    query: typeof i.query === 'string' ? i.query.trim().slice(0, 100) : '',
    status: isMyStatus(i.status) ? i.status : '',
    sort: isMySort(i.sort) ? i.sort : 'newest',
  };
}

/** How many narrowing choices are in use, not counting the search box. */
export const myNarrowedBy = (f: MyFilter): number => (f.status === '' ? 0 : 1);

/** The filter as an address query, for the download links. */
export function myFilterQuery(f: MyFilter): string {
  const q = new URLSearchParams();
  if (f.query !== '') q.set('query', f.query);
  if (f.status !== '') q.set('status', f.status);
  if (f.sort !== 'newest') q.set('sort', f.sort);
  return q.toString();
}
