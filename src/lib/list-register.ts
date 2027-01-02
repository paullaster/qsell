/**
 * What a person can ask of a simple register (find, narrow, sort), read from a request that is never trusted. Pure: the screen, the page of
 * rows, the figures and the downloaded files all read the request the same way. Each register says which choices it offers in a spec.
 */

export interface RegisterSpec {
  /** Every sort, by key, in the words shown. The first is the default (newest first, section 25). */
  sorts: Readonly<Record<string, string>>;
  /** What a row may be in: the choices of the "State" filter. */
  states: Readonly<Record<string, string>>;
  /** One more way to narrow the list, specific to the register (for example "Head office"). */
  kinds: Readonly<Record<string, string>>;
}

export interface RegisterFilter {
  query: string;
  state: string;
  kind: string;
  sort: string;
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const known = (v: unknown, choices: Readonly<Record<string, string>>): string => (typeof v === 'string' && Object.hasOwn(choices, v) ? v : '');

export const defaultSortOf = (spec: RegisterSpec): string => Object.keys(spec.sorts)[0] ?? '';

export const emptyRegisterFilter = (spec: RegisterSpec): RegisterFilter => ({ query: '', state: '', kind: '', sort: defaultSortOf(spec) });

/** What a request asks for. A value that is not one of the register's choices is dropped, never guessed at. */
export function readRegisterFilter(raw: unknown, spec: RegisterSpec): RegisterFilter {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    query: text(i.query, 100),
    state: known(i.state, spec.states),
    kind: known(i.kind, spec.kinds),
    sort: known(i.sort, spec.sorts) === '' ? defaultSortOf(spec) : known(i.sort, spec.sorts),
  };
}

/** How many narrowing choices are in use (the sort and the search box are not counted), for the "Clear all" button and the badge. */
export const registerNarrowedBy = (f: RegisterFilter): number => (f.state === '' ? 0 : 1) + (f.kind === '' ? 0 : 1);

export const registerUnfiltered = (f: RegisterFilter): boolean => f.query === '' && registerNarrowedBy(f) === 0;

/** The filter as a query string (for the download links), leaving out what is empty and the default sort. */
export function registerQuery(f: RegisterFilter, spec: RegisterSpec): string {
  const p = new URLSearchParams();
  if (f.query !== '') p.set('query', f.query);
  if (f.state !== '') p.set('state', f.state);
  if (f.kind !== '') p.set('kind', f.kind);
  if (f.sort !== defaultSortOf(spec)) p.set('sort', f.sort);
  return p.toString();
}

/** In words, what the list was narrowed by, so a downloaded file says what it holds. */
export function registerWords(f: RegisterFilter, spec: RegisterSpec, all: string): string {
  const parts: string[] = [];
  if (f.query !== '') parts.push(`matching “${f.query}”`);
  if (f.state !== '') parts.push((spec.states[f.state] ?? '').toLowerCase());
  if (f.kind !== '') parts.push((spec.kinds[f.kind] ?? '').toLowerCase());
  return parts.length === 0 ? all : `${all}, ${parts.join(', ')}`;
}
