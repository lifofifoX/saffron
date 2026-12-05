import { hex } from '@scure/base'
import { decodeAddressScript } from '../addresses/parse'
import type { BitcoinNetwork } from '../networks'
import type { AddressRole, Spend, WalletUtxo } from './types'

// A coin can carry thousands of inscriptions; only the first few are kept.
export const maximumInscriptionsPerCoin = 20

const coinbaseMaturity = 100

export type ChainCoin = { txid: string; vout: number; value: bigint; blockHeight: number | null }

export type CoinAddress = {
  address: string
  scriptPubKey?: string
  role: AddressRole
  spend: Spend
}

export type CoinAssets = { indexed: boolean; inscriptions: string[]; hasRunes?: boolean }

export type CoinTimes = { confirmations: number; lockStartTime: number | null }

export function walletCoin(
  coin: ChainCoin,
  address: CoinAddress,
  assets: CoinAssets,
  { confirmations, lockStartTime }: CoinTimes,
  network: BitcoinNetwork,
): WalletUtxo {
  return {
    txid: coin.txid,
    vout: coin.vout,
    value: coin.value,
    address: address.address,
    scriptPubKey:
      address.scriptPubKey ??
      hex.encode(decodeAddressScript(address.address, network).scriptPubKey),
    role: address.role,
    spend: address.spend,
    confirmations,
    lockStartTime,
    inscriptions: assets.inscriptions.slice(0, maximumInscriptionsPerCoin),
    inscriptionCount: assets.inscriptions.length,
    indexed: assets.indexed,
  }
}

export function confirmationsAt(blockHeight: number | null, tipHeight: number): number {
  if (blockHeight === null) return 0

  return Math.max(0, tipHeight - blockHeight + 1)
}

// A coinbase coin can't be spent before it matures, so until then it counts as pending.
export function coinConfirmations(coin: ChainCoin, tipHeight: number, isCoinbase: boolean): number {
  const confirmations = confirmationsAt(coin.blockHeight, tipHeight)

  return isCoinbase && confirmations < coinbaseMaturity ? 0 : confirmations
}
