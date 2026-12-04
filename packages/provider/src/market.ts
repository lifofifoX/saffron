import type { ProviderUtxo } from './common'

// Recovery-phrase accounts use the payment key at receive index zero as their stable identity.
// Each signed payout and change gets its own fresh address.
export type MarketAddress = { address: string; publicKey: string }
export type MarketAccount = { version: 1; ordinals: MarketAddress; payment: MarketAddress }
export type MarketMessages = Record<'ordinals' | 'payment', { address: string; message: string }>
export type MarketPackageRequest = {
  version: 1
  psbts: string[]
  parents: string[]
} & ({ kind: 'listing' } | { kind: 'purchase'; expectedSpendSats: number })

export type MarketRequests = {
  getMarketAccount(): Promise<MarketAccount>
  getMarketFundingUtxos(page: {
    cursor: number
    size: number
  }): Promise<{ utxos: ProviderUtxo[]; nextCursor: number | null }>
  signMarketMessages(messages: MarketMessages): Promise<{ ordinals: string; payment: string }>
  getMarketDestinations(request: { purpose: 'payout' | 'change'; count: number }): Promise<string[]>
  signMarketPackage(request: MarketPackageRequest): Promise<string[]>
}
