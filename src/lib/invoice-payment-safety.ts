/** Missing transaction evidence is not evidence that a sale is unpaid. */
export function assertNoInvoicePayments(result: { count: number | null; error: unknown }) {
  if (result.error || result.count === null) throw new Error("Could not verify payment activity. Please retry.");
  if (result.count > 0) throw new Error("A payment has already been detected — option can't be changed.");
}
