// One CSV writer for every export. Text that a spreadsheet would run as a
// formula is defused with a leading apostrophe; real numbers are written as
// numbers so negative accounting values stay numeric.

const FORMULA_LEAD = /^[=+\-@\t\r]/;
const PLAIN_NEGATIVE_NUMBER = /^-\d+(\.\d+)?$/;

/** Defuse text a spreadsheet would treat as a formula. Plain negative numbers are left alone. */
export function neutralizeCsvText(s: string): string {
  if (!FORMULA_LEAD.test(s) || PLAIN_NEGATIVE_NUMBER.test(s)) return s;
  return `'${s}`;
}

export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number" || typeof v === "bigint" || typeof v === "boolean") return String(v);
  const s = neutralizeCsvText(typeof v === "string" ? v : String(v));
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: unknown[][], eol = "\n"): string {
  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join(eol);
}
