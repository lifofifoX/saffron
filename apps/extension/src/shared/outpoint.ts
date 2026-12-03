// A coin as coin lists show it and refusals name it.
export function shortOutpoint(outpoint: string): string {
  const [txid = '', vout = ''] = outpoint.split(':')

  return `${txid.slice(0, 8)}…:${vout}`
}
