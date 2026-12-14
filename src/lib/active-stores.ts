/** Everyday store lists exclude closed stores; audit/history reads do not. */
export function activeStores<T>(query: { is(column: "deactivated_at", value: null): T }): T {
  return query.is("deactivated_at", null);
}