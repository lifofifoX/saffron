import type { BuildNetwork } from '@saffron/chain'
import type { Account } from './account'
import type { BackupTag } from './backup-tag'
import type { WalletEvents } from './wallet-events'

export type Env = {
  WALLETS: DurableObjectNamespace<WalletEvents>
  ACCOUNTS: DurableObjectNamespace<Account>
  BACKUPS: DurableObjectNamespace<BackupTag>
  EMPTY_WALLET_SECONDS: number // how long a wallet nobody has posted in is kept
  PORTAL_ORIGIN: string // the only site that signs in, and the only one CORS lets read accounts
  // Tests serve their own reveals. Otherwise the relay reads them from Saffron's default Esplora.
  ESPLORA_URLS?: Partial<Record<BuildNetwork, string>>
}
