// The first and last two groups of four, the ends a grouped ID is checked by.
export function shortTransactionId(txid: string): string {
  return `${txid.slice(0, 8)}…${txid.slice(-8)}`
}
