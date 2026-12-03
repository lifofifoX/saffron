import type { NetworkName } from '@saffron/core'

// mempool.space's pages, opened only when the user clicks. Regtest has no public explorer.
const explorerUrls: Record<NetworkName, string | null> = {
  mainnet: 'https://mempool.space',
  testnet4: 'https://mempool.space/testnet4',
  regtest: null,
}

export function transactionUrl(network: NetworkName, txid: string): string | null {
  const explorer = explorerUrls[network]

  return explorer ? `${explorer}/tx/${txid}` : null
}

// A coin, txid:vout, as its transaction's page with that output picked out.
export function outputUrl(network: NetworkName, outpoint: string): string | null {
  const [txid = '', vout = ''] = outpoint.split(':')
  const page = transactionUrl(network, txid)

  return page ? `${page}#vout=${vout}` : null
}
