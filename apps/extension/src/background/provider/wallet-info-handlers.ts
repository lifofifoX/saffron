import type { WalletInfo, WalletInfoRequests, WalletKind } from '@saffron/provider'
import { analyzeDescriptor } from '../services/miniscript-analysis'
import type { WalletRecord } from '../state/wallet-state'
import { connectedRecord, readSiteAccount } from './connections'
import type { ProviderHandler } from './provider-params'

const walletKinds: Record<WalletRecord['kind'], WalletKind> = {
  mnemonic: 'recovery-phrase',
  'private-key': 'private-key',
  ledger: 'ledger',
  miniscript: 'miniscript',
}

export const walletInfoHandlers: Record<keyof WalletInfoRequests, ProviderHandler> = {
  getWalletInfo: async (origin) => {
    const wallet = await connectedRecord(origin)
    const info = await walletInfoOf(wallet.record)
    await readSiteAccount(wallet, origin)
    return info
  },
}

async function walletInfoOf(record: WalletRecord): Promise<WalletInfo> {
  if (record.kind !== 'miniscript') return { kind: walletKinds[record.kind], policy: null }

  const { walletPolicy } = await analyzeDescriptor(record.descriptor, record.network)

  return { kind: walletKinds.miniscript, policy: walletPolicy.template }
}
