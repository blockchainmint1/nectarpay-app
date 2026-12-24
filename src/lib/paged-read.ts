// The database API returns at most 1000 rows per request (the server's row
// cap), whatever `.limit()` asks for, and it does so silently: a list of 2,300
// rows comes back as the first 1000 with no error. Any read that can outgrow
// one page goes through readAllRows. No server imports: browser code uses it too.

export const API_PAGE_ROWS = 1000;

type PageResult<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/**
 * Reads every row of a query, a page at a time. `page(from, to)` must return
 * the same query with `.range(from, to)` applied, and the query must have a
 * stable order ending in a unique column (usually `id`), or rows can be
 * skipped or repeated between pages. Throws on a failed page: a partial list
 * is never returned as if it were whole. `max` caps the total.
 */
export async function readAllRows<T>(
  page: (from: number, to: number) => PageResult<T>,
  max = 100_000,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += API_PAGE_ROWS) {
    const to = Math.min(from + API_PAGE_ROWS, max) - 1;
    const { data, error } = await page(from, to);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < to - from + 1) break;
  }
  return out;
}

/**
 * The most characters of filter values one request may carry. A list of ids in
 * `.in(...)` travels in the request's address, and the server refuses a request
 * whose address passes about 16 KB (HTTP 431): roughly 430 ids. 6000 characters
 * is about 150 ids and leaves room for the rest of the query.
 */
export const API_FILTER_CHARS = 6000;

/** Splits a list of filter values (de-duplicated) into pieces that each fit in one request. */
export function chunksForFilter<V extends string | number>(
  values: readonly V[],
  maxChars = API_FILTER_CHARS,
): V[][] {
  const out: V[][] = [];
  let cur: V[] = [];
  let size = 0;
  for (const v of new Set(values)) {
    const len = String(v).length + 3;
    if (cur.length && size + len > maxChars) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(v);
    size += len;
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * readAllRows for a query filtered by a list that may be long: the list is
 * split so no request is refused for its size, and each piece is read in pages.
 * `page(chunk, from, to)` returns the query with `.in(column, chunk)` and
 * `.range(from, to)` applied. Throws on any failed request.
 */
export async function readAllRowsIn<V extends string | number, T>(
  values: readonly V[],
  page: (chunk: V[], from: number, to: number) => PageResult<T>,
  max = 100_000,
): Promise<T[]> {
  const out: T[] = [];
  for (const chunk of chunksForFilter(values)) {
    if (out.length >= max) break;
    out.push(...(await readAllRows((from, to) => page(chunk, from, to), max - out.length)));
  }
  return out;
}
